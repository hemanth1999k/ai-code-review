import type { Completion, CompletionRequest, Effort, Provider } from "../src/lib/engine/providers/types";

/**
 * A scripted stand-in for a model, for the eval's dry run and for tests. It
 * reads the numbered diff it is given and reports lines that match simple
 * patterns, plus one deliberate false alarm (a "timezone" worry on date code)
 * that its verifier role refutes. It proves the plumbing, never the quality.
 */
const PATTERNS: { re: RegExp; category: string; severity: string; title: string; cwe: string | null }[] = [
  { re: /findUnique\(\{ where: \{ id: req\.params\.id/, category: "security", severity: "high", title: "Invoice fetched by id without an ownership check", cwe: "CWE-639" },
  { re: /ILIKE '%\$\{/, category: "security", severity: "critical", title: "SQL injection in user search", cwe: "CWE-89" },
  { re: /path\.join\(ROOT, String\(req/, category: "security", severity: "high", title: "Path traversal in download", cwe: "CWE-22" },
  { re: /await fetch\(url, \{ redirect/, category: "security", severity: "high", title: "Server-side request forgery in preview", cwe: "CWE-918" },
  { re: /admin\.delete\("\/admin\/users\/:id", requireUser,/, category: "security", severity: "critical", title: "Delete user route lacks requireAdmin", cwe: "CWE-862" },
  { re: /return signature === expected/, category: "security", severity: "medium", title: "Signature compared in non-constant time", cwe: "CWE-208" },
  { re: /const \w+_API_KEY = "/, category: "security", severity: "high", title: "Live API key committed", cwe: "CWE-798" },
  { re: /dangerouslySetInnerHTML/, category: "security", severity: "high", title: "Comment text rendered as HTML", cwe: "CWE-79" },
  { re: /const start = pageNumber \* size/, category: "correctness", severity: "medium", title: "First page skipped", cwe: null },
  { re: /balance: wallet\.balance - amount/, category: "reliability", severity: "high", title: "Withdrawal race overdraws the wallet", cwe: null },
  { re: /findUnique\(\{ where: \{ id: p\.authorId/, category: "performance", severity: "medium", title: "N+1 query for authors", cwe: null },
  { re: /toISOString\(\)\.slice\(0, 10\)/, category: "correctness", severity: "medium", title: "Possible timezone bug in date formatting", cwe: null },
];

const AREAS: Record<string, string[]> = {
  security: ["security"],
  correctness: ["correctness", "testing"],
  reliability: ["reliability", "performance"],
  bloat: ["bloat", "maintainability"],
};

function roleOf(system: string): "triage" | "verifier" | "generalist" | keyof typeof AREAS {
  if (system.startsWith("You plan a code review")) return "triage";
  if (system.startsWith("You are the verifier")) return "verifier";
  for (const area of Object.keys(AREAS)) if (system.includes(`You are the ${area === "bloat" ? "maintainability" : area === "reliability" ? "reliability and performance" : area} specialist`)) return area as keyof typeof AREAS;
  return "generalist";
}

/** File, new-line number and text of every added line in the numbered diffs. */
function addedLines(user: string): { file: string; line: number; text: string }[] {
  const out: { file: string; line: number; text: string }[] = [];
  let file: string | null = null;
  for (const l of user.split("\n")) {
    const head = /^<<<\w+ DIFF (.+) \((?:added|modified|deleted|renamed)\)>>>$/.exec(l);
    if (head) {
      file = head[1];
      continue;
    }
    if (/^<<<\w+ /.test(l)) {
      file = null;
      continue;
    }
    const m = /^N(\d+) \+ ?(.*)$/.exec(l);
    if (file && m) out.push({ file, line: Number(m[1]), text: m[2] });
  }
  return out;
}

function review(user: string, allowed: string[] | null) {
  const findings = [];
  for (const a of addedLines(user)) {
    for (const p of PATTERNS) {
      if (!p.re.test(a.text)) continue;
      if (allowed && !allowed.includes(p.category)) continue;
      findings.push({
        severity: p.severity, category: p.category, file: a.file, line: a.line, side: "new", title: p.title,
        evidence: a.text.trim().slice(0, 200), problem: `${p.title}.`, impact: "Scripted impact.", fix: "Scripted fix.",
        cwe: p.cwe, confidence: 0.8, exploitScenario: p.category === "security" ? "An attacker sends a crafted request." : null,
      });
    }
  }
  return { summary: "Scripted review.", riskLevel: findings.length ? "high" : "low", findings, filesReviewed: [], filesSkipped: [], limitations: [], recommendedTests: [], bloatLines: 0 };
}

export function fakeModel(model = "fake-model", effort?: Effort): Provider {
  const self: Provider = {
    id: "claude",
    label: "Fake",
    model,
    effort,
    with: (o) => fakeModel(o.model ?? model, o.effort ?? effort),
    async complete(req: CompletionRequest): Promise<Completion> {
      const role = roleOf(req.system);
      let body: unknown;
      if (role === "triage") body = { agents: Object.keys(AREAS).map((agent) => ({ agent, run: true, files: [], focus: "" })), summary: "Scripted plan." };
      else if (role === "verifier") {
        const verdicts = [];
        for (const m of req.user.matchAll(/<<<\w+ FINDING (\d+)>>>\n\[(\w+) \w+\] [^\n]* - ([^\n]+)/g)) {
          const refute = /timezone/i.test(m[3]);
          verdicts.push({ id: Number(m[1]), verdict: refute ? "refuted" : "confirmed", severity: m[2], reason: refute ? "toISOString is UTC by design here." : "The quoted code does this." });
        }
        body = { verdicts };
      } else body = review(req.user, role === "generalist" ? null : AREAS[role]);
      return { text: JSON.stringify(body), model, inputTokens: Math.ceil((req.system.length + req.user.length) / 4), outputTokens: 400 };
    },
  };
  return self;
}
