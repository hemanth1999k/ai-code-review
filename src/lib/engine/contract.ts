import { z } from "zod";

/**
 * What the model must return. One shape for every provider; anything that does
 * not parse is rejected before a single comment is posted.
 */
export const SEVERITIES = ["critical", "high", "medium", "low"] as const;
export type Severity = (typeof SEVERITIES)[number];

export const CATEGORIES = ["correctness", "security", "performance", "reliability", "maintainability", "testing", "bloat"] as const;
export type Category = (typeof CATEGORIES)[number];

/** Lower is worse, so "at least medium" is rank <= 2. */
export const severityRank = (s: Severity) => SEVERITIES.indexOf(s);

const text = (max: number) => z.string().trim().min(1).max(max);

export const Finding = z.object({
  severity: z.enum(SEVERITIES),
  category: z.enum(CATEGORIES),
  file: text(500),
  line: z.number().int().positive().nullable(),
  side: z.enum(["new", "old"]),
  title: text(120),
  evidence: text(600),
  problem: text(600),
  impact: text(600),
  fix: text(600),
  /** CWE id such as "CWE-639", for security findings. Null or absent otherwise. */
  cwe: z.string().trim().max(20).regex(/^CWE-\d{1,5}$/i).nullable().optional().catch(null),
  /** How sure the model is, 0 to 1. */
  confidence: z.number().min(0).max(1).nullable().optional().catch(null),
  /** For security findings: who does what, step by step, to exploit it. */
  exploitScenario: z.string().trim().max(600).nullable().optional().catch(null),
});
export type Finding = z.infer<typeof Finding>;

export const VERDICTS = ["confirmed", "refuted", "uncertain"] as const;
export type Verdict = (typeof VERDICTS)[number];

/**
 * A finding as the orchestrator carries it after merging: which agents found it
 * and what the verifier said. Never produced by a model directly.
 */
export interface Found extends Finding {
  foundBy: string[];
  verdict?: Verdict;
  verdictReason?: string;
}

export const Review = z.object({
  summary: text(1200),
  riskLevel: z.enum(["low", "medium", "high", "critical"]),
  findings: z.array(Finding).max(50),
  filesReviewed: z.array(z.string().max(500)).max(500),
  filesSkipped: z.array(z.object({ file: z.string().max(500), reason: z.string().max(200) })).max(500),
  limitations: z.array(z.string().max(400)).max(20),
  recommendedTests: z.array(z.string().max(300)).max(20),
  /** The model's estimate of how many added lines the change does not need. */
  bloatLines: z.number().int().min(0).max(1_000_000).default(0),
});
export type Review = z.infer<typeof Review>;

export type Parsed<T> = { ok: true; value: T } | { ok: false; error: string };

/** Parses model output against a schema, tolerating a code fence or stray prose around the JSON. */
export function parseJson<T>(raw: string, schema: z.ZodType<T, z.ZodTypeDef, unknown>, what = "answer"): Parsed<T> {
  const start = raw.indexOf("{");
  const end = raw.lastIndexOf("}");
  if (start === -1 || end <= start) return { ok: false, error: "The model did not return a JSON object." };
  let data: unknown;
  try {
    data = JSON.parse(raw.slice(start, end + 1));
  } catch {
    return { ok: false, error: "The model returned malformed JSON." };
  }
  const r = schema.safeParse(data);
  if (!r.success) {
    const i = r.error.issues[0];
    return { ok: false, error: `The model's ${what} did not match the contract (${i?.path.join(".") || "root"}: ${i?.message}).` };
  }
  return { ok: true, value: r.data };
}

export function parseReview(raw: string): { ok: true; review: Review } | { ok: false; error: string } {
  const r = parseJson(raw, Review, "review");
  return r.ok ? { ok: true, review: r.value } : r;
}

/** Triage: which specialists should look at which files. */
export const Triage = z.object({
  agents: z
    .array(
      z.object({
        agent: z.string().trim().min(1).max(40),
        run: z.boolean(),
        files: z.array(z.string().max(500)).max(500),
        focus: z.string().max(600),
      }),
    )
    .max(10),
  summary: z.string().max(600),
});
export type Triage = z.infer<typeof Triage>;

/** The verifier's answer: one verdict per numbered finding. */
export const Verification = z.object({
  verdicts: z
    .array(
      z.object({
        id: z.number().int().min(1),
        verdict: z.enum(VERDICTS),
        severity: z.enum(SEVERITIES),
        reason: z.string().trim().min(1).max(600),
        /** The id of another finding that reports the same defect, when this one repeats it. */
        duplicateOf: z.number().int().min(1).nullable().optional().catch(null),
      }),
    )
    .max(100),
});
export type Verification = z.infer<typeof Verification>;
