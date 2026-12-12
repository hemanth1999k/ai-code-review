import type { CodeHost, PullRef } from "../hosts/types";
import { severityRank, type Finding, type Parsed } from "./contract";
import { estimateTokens } from "./cost";
import type { DiffFile } from "./diff";
import { renderNumbered } from "./diff";
import { fingerprintKey, type Placed } from "./findings";
import type { PromptFile } from "./prompt";
import { ProviderError } from "./providers";
import type { Completion, CompletionTools, OutputSchema, Provider } from "./providers/types";
import { redact } from "./redact";
import { skipReason } from "./skip";

/**
 * Pieces every review runner shares: choosing what the models see, asking a
 * model for checked JSON, and merging several reviewers' findings.
 */
export class ReviewError extends Error {
  constructor(
    message: string,
    public status = 422,
  ) {
    super(message);
  }
}

export const posInt = (v: string | undefined, fallback: number) => (Number(v) > 0 ? Math.floor(Number(v)) : fallback);

export interface Collected {
  shown: PromptFile[];
  /** Paths of the files the models were shown. */
  reviewed: string[];
  skipped: { file: string; reason: string }[];
  eligible: number;
  redactions: number;
  estimatedInput: number;
}

/** Keeps the diff of every reviewable file, then adds whole files, smallest first, while they fit. */
export async function collect(host: CodeHost, ref: PullRef, head: string, files: DiffFile[], budgetTokens: number, baseTokens: number): Promise<Collected> {
  const skipped: { file: string; reason: string }[] = [];
  const eligible: DiffFile[] = [];
  for (const f of files) {
    const reason = skipReason(f.path, { binary: f.binary });
    if (reason) skipped.push({ file: f.path, reason });
    else eligible.push(f);
  }

  let redactions = 0;
  let used = baseTokens;
  const shown: PromptFile[] = [];
  const reviewed: DiffFile[] = [];

  for (const f of eligible) {
    const r = redact(renderNumbered(f));
    const cost = estimateTokens(r.text) + 40;
    if (used + cost > budgetTokens) {
      skipped.push({ file: f.path, reason: "did not fit in the size limit" });
      continue;
    }
    used += cost;
    redactions += r.count;
    shown.push({ path: f.path, status: f.status, diff: r.text });
    reviewed.push(f);
  }

  // Whole files give the model the code around a change. Deleted files have none.
  const wanted = reviewed.filter((f) => f.status !== "deleted");
  const fetched = await Promise.all(wanted.map(async (f) => ({ path: f.path, text: await host.getFileAt(ref, head, f.path) })));
  for (const { path, text } of fetched.filter((x) => x.text !== null).sort((a, b) => a.text!.length - b.text!.length)) {
    const r = redact(text!);
    const cost = estimateTokens(r.text) + 40;
    if (used + cost > budgetTokens) continue;
    used += cost;
    redactions += r.count;
    const entry = shown.find((s) => s.path === path);
    if (entry) entry.full = r.text;
  }

  return { shown, reviewed: reviewed.map((f) => f.path), skipped, eligible: eligible.length, redactions, estimatedInput: used };
}

export interface Usage {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
}

export const NO_USAGE: Usage = { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 };
export const addUsage = (a: Usage, b: Partial<Usage>): Usage => ({
  inputTokens: a.inputTokens + (b.inputTokens ?? 0),
  outputTokens: a.outputTokens + (b.outputTokens ?? 0),
  cacheReadTokens: a.cacheReadTokens + (b.cacheReadTokens ?? 0),
  cacheWriteTokens: a.cacheWriteTokens + (b.cacheWriteTokens ?? 0),
});

export interface Asked<T> {
  value: T;
  model: string;
  usage: Usage;
}

export interface AskOptions<T> {
  system: string;
  user: string;
  schema: OutputSchema;
  parse: (raw: string) => Parsed<T>;
  maxOutputTokens: number;
  signal?: AbortSignal;
  tools?: CompletionTools;
}

/** Asks one model for JSON, with a single repair attempt if its answer does not parse. */
export async function askJson<T>(provider: Provider, o: AskOptions<T>): Promise<Asked<T>> {
  const request = { system: o.system, user: o.user, maxOutputTokens: o.maxOutputTokens, signal: o.signal, tools: o.tools, schema: o.schema };
  let usage = NO_USAGE;
  const add = (c: Completion) => (usage = addUsage(usage, c));
  let answer = await provider.complete(request);
  add(answer);
  let parsed = o.parse(answer.text);
  if (!parsed.ok) {
    // Tell the model what was wrong with its answer, nothing more. No lookups the second time.
    answer = await provider.complete({ ...request, tools: undefined, user: `${o.user}\n\nYour previous answer was rejected: ${parsed.error} Answer again with one valid JSON object.` });
    add(answer);
    parsed = o.parse(answer.text);
    if (!parsed.ok) throw new ProviderError(`${provider.label} did not return a usable answer. ${parsed.error}`, 502);
  }
  return { value: parsed.value, model: answer.model, usage };
}

export interface Merged {
  placed: Placed;
  /** Who found each finding, keyed the same way the findings are matched. */
  foundBy: Map<Finding, string[]>;
}

/**
 * Puts several reviewers' findings into one list. Two findings on the same
 * changed line in the same category are one finding, credited to both.
 * Findings without a line are matched by file, category and title.
 */
export function mergePlaced(parts: { label: string; placed: Placed }[], maxInline: number): Merged {
  const foundBy = new Map<Finding, string[]>();
  const inlineByKey = new Map<string, Finding>();
  const summaryByKey = new Map<string, Finding>();
  const minorByKey = new Map<string, Finding>();
  const out: Placed = { inline: [], summaryOnly: [], minor: [], dropped: 0, overCap: 0 };

  const credit = (f: Finding, label: string) => {
    const who = foundBy.get(f) ?? [];
    if (!who.includes(label)) who.push(label);
    foundBy.set(f, who);
  };

  for (const { label, placed } of parts) {
    out.dropped += placed.dropped;
    for (const f of placed.inline) {
      const key = `${f.file}|${f.side}|${f.line}|${f.category}`;
      const seen = inlineByKey.get(key);
      if (seen) credit(seen, label);
      else {
        inlineByKey.set(key, f);
        credit(f, label);
      }
    }
    for (const [list, byKey] of [[placed.summaryOnly, summaryByKey], [placed.minor, minorByKey]] as const) {
      for (const f of list) {
        const key = fingerprintKey(f);
        const seen = byKey.get(key);
        if (seen) credit(seen, label);
        else {
          byKey.set(key, f);
          credit(f, label);
        }
      }
    }
  }
  out.minor = [...minorByKey.values()];

  // Worst first, then the ones more than one reviewer agreed on.
  const ranked = [...inlineByKey.values()].sort(
    (a, b) => severityRank(a.severity) - severityRank(b.severity) || (foundBy.get(b)?.length ?? 0) - (foundBy.get(a)?.length ?? 0),
  );
  out.inline = ranked.slice(0, maxInline);
  const overflow = ranked.slice(maxInline);
  out.overCap = overflow.length;
  out.summaryOnly = [...summaryByKey.values(), ...overflow];
  return { placed: out, foundBy };
}

export const unique = (items: string[], max: number) => [...new Set(items.map((x) => x.trim()).filter(Boolean))].slice(0, max);

export const placeOptions = (env: Record<string, string | undefined> = process.env) => ({
  minSeverity: env.MIN_SEVERITY === "low" ? ("low" as const) : ("medium" as const),
  maxInline: posInt(env.MAX_INLINE_COMMENTS, 10),
});

export const largeChangeLines = (env: Record<string, string | undefined> = process.env) => posInt(env.LARGE_CHANGE_LINES, 800);
