import { randomBytes } from "node:crypto";

import type { CodeHost, PullRef } from "../hosts/types";
import {
  enabledSpecialists,
  providerFromSpec,
  SPECIALISTS,
  specialistModel,
  specialistSystem,
  specOf,
  TRIAGE_SYSTEM,
  triageModel,
  VERIFIER_SYSTEM,
  verifierModel,
  type ModelSpec,
  type SpecialistId,
} from "./agents";
import { CATEGORIES, parseJson, parseReview, severityRank, Triage, Verification, type Category, type Found, type Review, type Severity, type Verdict } from "./contract";
import { addUsage, askJson, collect, largeChangeLines, mergePlaced, NO_USAGE, placeOptions, posInt, ReviewError, unique, type Collected, type Usage } from "./core";
import { costUsd, estimateTokens, limits, usageCostUsd } from "./cost";
import { parseDiff, totals, type DiffFile } from "./diff";
import { dropAnswered, fingerprintKey, isAnswered, placeFindings, type AnsweredKey, type Placed } from "./findings";
import { buildUserPrompt, DEEP_SYSTEM_PROMPT, SYSTEM_PROMPT, type AnsweredFinding } from "./prompt";
import { availableProviders, ProviderError, type Provider } from "./providers";
import { redact } from "./redact";
import { extraToolNames, osvChecker, repoTools, type DependencyChecker, type RepoReader, type RepoToolStats } from "./repo-tools";
import { fetchSnapshot, type Snapshot } from "./repo-snapshot";
import { renderInline, renderSummary, type TeamLine } from "./render";
import { OUTPUT } from "./schema";

/**
 * A review as a team: triage decides who reads what, specialists review in
 * parallel, a verifier tries to knock down every serious finding, and what is
 * left is merged and rendered. Every step takes and returns plain data, so a
 * job queue can run each one as its own durable step; runAgents() runs them
 * all in one process.
 *
 * REVIEW_MODE=classic runs v2's single generalist reviewer instead, with no
 * triage and no verifier: the baseline the eval compares against.
 */

type Env = Record<string, string | undefined>;

export interface InlineComment {
  file: string;
  line: number;
  side: "new" | "old";
  severity: Severity;
  body: string;
}

export interface AgentSummary {
  key: string;
  label: string;
  model: string;
  findings: number;
  costUsd: number | null;
  error?: string;
  deep?: RepoToolStats;
}

export interface ReviewResult {
  pullRequest: { title: string; url: string; author: string; head: string; sourceBranch: string; destinationBranch: string; state: string };
  summary: string;
  inline: InlineComment[];
  model: string;
  provider: string;
  costUsd: number | null;
  inputTokens: number;
  outputTokens: number;
  seconds: number;
  /** Present when the review looked beyond the diff. */
  deep?: RepoToolStats;
  /** Who did what, for the summary, the web page and the history. */
  agents: AgentSummary[];
  verifier?: { model: string; confirmed: number; refuted: number; uncertain: number; /** Repeats of another finding, folded into it. */ merged?: number; error?: string };
  /** Every finding that survived, and every one the verifier refuted, for the history. */
  findings: { finding: Found; placement: "inline" | "summary" | "minor" | "refuted" }[];
  /** The memory notes the reviewers were given. */
  memoryUsed: number;
}

/** What the team already knows about a repository, loaded from the history store. */
export interface MemoryContext {
  /** Conventions, trusted helpers and rules, as short plain sentences. */
  notes: string[];
  /** Findings the team dismissed on earlier pull requests: never raised again. */
  dismissed: AnsweredKey[];
}

export interface RunOptions {
  host: CodeHost;
  ref: PullRef;
  /** How people ask for a review, for hints in the summary. */
  command?: string;
  /** The models the person picked: each specialist runs on each of them. */
  providers: Provider[];
  requestedBy: string;
  signal?: AbortSignal;
  /** Let the models look things up in the rest of the repository. Slower and dearer. */
  deep?: boolean;
  /** Earlier findings people replied to on this pull request: shown to the models and never raised again. */
  answered?: AnsweredFinding[];
  /** The team's memory, or a loader given the files the pull request changes. */
  memory?: MemoryContext | ((changedFiles: string[]) => Promise<MemoryContext>);
  env?: Env;
}

// ------------------------------------------------------------------ plan

export interface AgentTask {
  key: string;
  specialist: SpecialistId | "generalist";
  label: string;
  model: ModelSpec;
  /** Paths this agent reads; empty means every reviewed file. */
  files: string[];
  focus: string;
  tools: boolean;
}

export interface Prepared {
  ref: PullRef;
  started: number;
  deep: boolean;
  classic: boolean;
  requestedBy: string;
  command?: string;
  pr: ReviewResult["pullRequest"] & { description: string };
  diff: DiffFile[];
  collected: Collected;
  answered: AnsweredFinding[];
  memory: MemoryContext;
  nonce: string;
  tasks: AgentTask[];
  verifier: ModelSpec | null;
  triage: { summary: string; model: string; usage: Usage } | null;
  estimateUsd: number;
}

/** A deep review is re-read on every round of lookups: it costs a few times a normal one. */
const DEEP_COST_FACTOR = 3;
const MEMORY_TOKEN_CAP = 2_000;

/** Short notes first, and no more than fit in a small budget. */
function capMemory(notes: string[]): string[] {
  let used = 0;
  const out: string[] = [];
  for (const n of [...new Set(notes.map((x) => redact(x.replace(/\s+/g, " ").trim()).text).filter(Boolean))].sort((a, b) => a.length - b.length)) {
    const t = estimateTokens(n) + 4;
    if (used + t > MEMORY_TOKEN_CAP) break;
    used += t;
    out.push(n.slice(0, 400));
  }
  return out;
}

function triageUser(c: Collected, pr: { title: string }, diff: DiffFile[], nonce: string): string {
  const open = `<<<${nonce} CHANGED FILES>>>`;
  const close = `<<<${nonce} END>>>`;
  const byPath = new Map(diff.map((d) => [d.path, d]));
  const rows = c.reviewed.map((p) => {
    const d = byPath.get(p)!;
    const added = d.lines.filter((l) => l.kind === "add").length;
    const removed = d.lines.filter((l) => l.kind === "del").length;
    const excerpt = d.lines
      .filter((l) => l.kind === "add")
      .slice(0, 12)
      .map((l) => `    + ${l.text.slice(0, 140)}`)
      .join("\n");
    return `${p} (${d.status}, +${added} -${removed})\n${redact(excerpt).text}`;
  });
  return [`Pull request title: ${redact(pr.title).text.slice(0, 200)}`, "", open, ...rows, close].join("\n");
}

/**
 * Fetches the pull request, decides what the reviewers see and who reviews
 * what, and refuses before spending if the estimate is over the cap.
 */
export async function prepareReview(o: RunOptions): Promise<Prepared> {
  const env = o.env ?? process.env;
  const started = Date.now();
  const lim = limits(env);
  if (o.providers.length === 0) throw new ReviewError("No model was chosen for this review.");
  const classic = (env.REVIEW_MODE ?? "").toLowerCase() === "classic";

  const pr = await o.host.getPullRequest(o.ref);
  const diff = parseDiff(await o.host.getDiff(o.ref));
  if (diff.length === 0) throw new ReviewError("This pull request has no changes to review.");

  const collected = await collect(o.host, o.ref, pr.head, diff, lim.maxInputTokens, estimateTokens(SYSTEM_PROMPT));
  if (collected.reviewed.length === 0) throw new ReviewError("Nothing in this pull request is reviewable: every changed file is generated, binary, a lock file, or too large.");

  const nonce = randomBytes(6).toString("hex");
  const deep = !!o.deep;
  const loaded = typeof o.memory === "function" ? await o.memory(collected.reviewed).catch(() => undefined) : o.memory;
  const memory: MemoryContext = { notes: capMemory(loaded?.notes ?? []), dismissed: (loaded?.dismissed ?? []).slice(0, 500) };

  // Who reviews what.
  let tasks: AgentTask[] = [];
  let triage: Prepared["triage"] = null;
  const label = (base: string, finder: Provider) => (o.providers.length > 1 ? `${base} (${finder.label})` : base);

  if (classic) {
    tasks = o.providers.map((p, i) => ({ key: `generalist-${i}`, specialist: "generalist", label: p.label, model: specOf(p), files: [], focus: "", tools: deep }));
  } else {
    const team = enabledSpecialists(env);
    const plan = new Map<SpecialistId, { run: boolean; files: string[]; focus: string }>(team.map((id) => [id, { run: true, files: [], focus: "" }]));
    const triager = triageModel(o.providers, env);
    const minFiles = posInt(env.TRIAGE_MIN_FILES, 4);
    if (triager && team.length > 1 && collected.reviewed.length >= minFiles && (env.TRIAGE ?? "").toLowerCase() !== "off") {
      try {
        const asked = await askJson(triager, {
          system: TRIAGE_SYSTEM,
          user: triageUser(collected, pr, diff, nonce),
          schema: OUTPUT.triage,
          parse: (raw) => parseJson(raw, Triage, "plan"),
          maxOutputTokens: 4_000,
          signal: o.signal,
        });
        const reviewed = new Set(collected.reviewed);
        for (const a of asked.value.agents) {
          const entry = plan.get(a.agent.toLowerCase() as SpecialistId);
          if (!entry) continue;
          entry.run = a.run;
          entry.files = a.files.filter((f) => reviewed.has(f));
          entry.focus = a.focus.slice(0, 600);
        }
        // Security never skipped on code: a missed vulnerability costs more than a review.
        const sec = plan.get("security");
        if (sec && !sec.run && collected.reviewed.some((p) => !/\.(md|mdx|txt|rst|adoc)$/i.test(p))) sec.run = true;
        if (![...plan.values()].some((p) => p.run)) for (const p of plan.values()) p.run = true;
        triage = { summary: asked.value.summary.slice(0, 600), model: asked.model, usage: asked.usage };
      } catch {
        // A failed plan is not a failed review: everyone reads everything.
        triage = null;
      }
    }

    for (const id of team) {
      const p = plan.get(id)!;
      if (!p.run) continue;
      // Bloat is cheap and judged the same by any model: run it once.
      const finders = id === "bloat" ? o.providers.slice(0, 1) : o.providers;
      finders.forEach((finder, i) => {
        tasks.push({ key: `${id}-${i}`, specialist: id, label: label(SPECIALISTS[id].label, finder), model: specOf(specialistModel(id, finder, env)), files: p.files, focus: p.focus, tools: deep && SPECIALISTS[id].usesTools });
      });
    }
  }

  const verifier = classic ? null : verifierModel(o.providers, availableFor(o.providers, env), env);

  // Refuse before spending, on the worst case: every agent reading its whole
  // prompt and writing a full-length answer.
  const sizeOf = (files: string[]) => (files.length === 0 ? collected.estimatedInput : collected.shown.filter((s) => files.includes(s.path)).reduce((n, s) => n + estimateTokens(s.diff + (s.full ?? "")) + 80, estimateTokens(SYSTEM_PROMPT)));
  let estimate = tasks.reduce((sum, t) => sum + (costUsd(t.model.model, sizeOf(t.files) + estimateTokens(memory.notes.join("\n")), lim.maxOutputTokens, env) ?? 0) * (t.tools ? DEEP_COST_FACTOR : 1), 0);
  if (verifier) estimate += (costUsd(verifier.model, collected.estimatedInput + 6_000, 8_000, env) ?? 0) * (deep ? 2 : 1);
  if (estimate > lim.maxCostUsd) {
    throw new ReviewError(`This review could cost about $${estimate.toFixed(2)}, over the $${lim.maxCostUsd.toFixed(2)} limit for one review. Ask for fewer models, turn off deep, or raise MAX_COST_PER_REVIEW_USD.`);
  }

  return {
    ref: o.ref,
    started,
    deep,
    classic,
    requestedBy: o.requestedBy,
    command: o.command,
    pr: { title: pr.title, url: pr.url, author: pr.author, head: pr.head, sourceBranch: pr.sourceBranch, destinationBranch: pr.destinationBranch, state: pr.state, description: pr.description },
    diff,
    collected,
    answered: (o.answered ?? []).slice(0, 30).map((a) => ({ ...a, finding: redact(a.finding).text, replies: a.replies.map((r) => redact(r).text) })),
    memory,
    nonce,
    tasks,
    verifier: verifier ? specOf(verifier) : null,
    triage,
    estimateUsd: estimate,
  };
}

/** Every provider with a key; the finders themselves when the registry has none (tests with fake providers). */
function availableFor(finders: Provider[], env: Env): Provider[] {
  const all = availableProviders(env);
  return all.length ? all : finders;
}

// ------------------------------------------------------------------ repository access

interface Access {
  reader: RepoReader;
  whole: boolean;
  dispose(): Promise<void>;
}

/** The repository at the reviewed commit: a copy when possible, else file by file through the host. */
async function openRepository(host: CodeHost, p: Prepared, env: Env): Promise<Access> {
  const fileCache = new Map<string, Promise<string | null>>();
  const byRequest: RepoReader = {
    listFiles: (dir, depth) => host.listFiles(p.ref, p.pr.head, dir, depth),
    readFile: (path) => {
      const hit = fileCache.get(path);
      if (hit) return hit;
      const fetched = host.getFileAt(p.ref, p.pr.head, path);
      fileCache.set(path, fetched);
      return fetched;
    },
  };
  const access = host.gitAccess(p.ref);
  let snapshot: Snapshot | null = access
    ? await fetchSnapshot({ ...access, branch: p.pr.sourceBranch, maxBytes: posInt(env.DEEP_MAX_CLONE_MB, 60) * 1_000_000, timeoutMs: 40_000, depth: posInt(env.DEEP_HISTORY_DEPTH, 50) })
    : null;
  // A host may give the pull request's commit as a short hash; the copy knows the full one.
  if (snapshot && !(p.pr.head.length >= 7 && snapshot.commit.startsWith(p.pr.head))) {
    await snapshot.dispose();
    snapshot = null;
  }
  return snapshot ? { reader: snapshot, whole: true, dispose: () => snapshot!.dispose() } : { reader: byRequest, whole: false, dispose: async () => undefined };
}

function toolBox(access: Access, deps: { dependencies?: DependencyChecker }, env: Env) {
  const deadline = Date.now() + posInt(env.AGENT_TIME_BUDGET_SECONDS, 170) * 1000;
  return repoTools(
    access.reader,
    {
      maxLookups: posInt(env.DEEP_MAX_LOOKUPS, access.whole ? 30 : 12),
      maxFilesRead: access.whole ? 100_000 : posInt(env.DEEP_MAX_FILES, 150),
      searchFileCap: access.whole ? 100_000 : 100,
      deadline,
    },
    posInt(env.DEEP_MAX_ROUNDS, 10),
    Date.now,
    { dependencies: deps.dependencies },
  );
}

const dependencyChecker = (env: Env, override?: DependencyChecker | null): DependencyChecker | undefined =>
  override === null ? undefined : (override ?? ((env.DEPENDENCY_CHECK ?? "").toLowerCase() === "off" ? undefined : osvChecker));

// ------------------------------------------------------------------ one agent

export interface AgentRun {
  key: string;
  label: string;
  specialist: AgentTask["specialist"];
  model: string;
  ok: boolean;
  error?: string;
  review?: Review;
  usage: Usage;
  costUsd: number | null;
  deep?: RepoToolStats;
  /** Findings outside the agent's categories, dropped. */
  offTopic: number;
}

export interface StepDeps {
  host: CodeHost;
  signal?: AbortSignal;
  env?: Env;
  /** Overrides the OSV lookup; null turns dependency lookups off. */
  dependencies?: DependencyChecker | null;
}

/** Runs one specialist. Never throws for a model failure: the run says what went wrong. */
export async function runAgentTask(p: Prepared, task: AgentTask, deps: StepDeps): Promise<AgentRun> {
  const env = deps.env ?? process.env;
  const lim = limits(env);
  const base: AgentRun = { key: task.key, label: task.label, specialist: task.specialist, model: task.model.model, ok: false, usage: NO_USAGE, costUsd: 0, offTopic: 0 };
  const provider = providerFromSpec(task.model, env);
  if (!provider) return { ...base, error: `No API key for ${task.model.provider}.` };

  const files = task.files.length ? p.collected.shown.filter((s) => task.files.includes(s.path)) : p.collected.shown;
  const others = task.files.length ? p.collected.reviewed.filter((x) => !task.files.includes(x)) : [];
  const focus = [task.focus, others.length ? `Other reviewers cover these changed files, which you were not given: ${others.slice(0, 40).join(", ")}.` : ""].filter(Boolean).join(" ");

  const user = buildUserPrompt({
    title: redact(p.pr.title).text,
    description: redact(p.pr.description).text,
    files,
    skipped: p.collected.skipped,
    answered: p.answered,
    deep: task.tools,
    nonce: p.nonce,
    memory: p.memory.notes,
    focus: focus || undefined,
  });

  let access: Access | null = null;
  try {
    let tools: ReturnType<typeof toolBox> | undefined;
    let extra: string[] = [];
    if (task.tools) {
      access = await openRepository(deps.host, p, env);
      const dependencies = task.specialist === "security" ? dependencyChecker(env, deps.dependencies) : undefined;
      tools = toolBox(access, { dependencies }, env);
      extra = extraToolNames(access.reader, { dependencies });
    }
    const system = task.specialist === "generalist" ? (task.tools ? DEEP_SYSTEM_PROMPT : SYSTEM_PROMPT) : specialistSystem(SPECIALISTS[task.specialist], task.tools, extra);
    const asked = await askJson(provider, {
      system,
      user,
      schema: OUTPUT.review,
      parse: (raw) => {
        const r = parseReview(raw);
        return r.ok ? { ok: true, value: r.review } : r;
      },
      maxOutputTokens: lim.maxOutputTokens,
      signal: deps.signal,
      tools,
    });
    const allowed: Category[] = task.specialist === "generalist" ? [...CATEGORIES] : SPECIALISTS[task.specialist].categories;
    const kept = asked.value.findings.filter((f) => allowed.includes(f.category));
    return {
      ...base,
      ok: true,
      model: asked.model,
      review: { ...asked.value, findings: kept },
      usage: asked.usage,
      costUsd: usageCostUsd(asked.model, asked.usage, env),
      deep: tools ? { ...tools.stats(), whole: access?.whole } : undefined,
      offTopic: asked.value.findings.length - kept.length,
    };
  } catch (err) {
    if (err instanceof Error && err.name === "AbortError") throw err;
    const message = err instanceof ProviderError || err instanceof ReviewError ? err.message : "The agent failed unexpectedly.";
    return { ...base, error: message };
  } finally {
    await access?.dispose();
  }
}

// ------------------------------------------------------------------ merge

interface Pooled {
  placed: Placed;
  found: Found[];
}

const findingId = (f: Found) => `${fingerprintKey(f)}|${f.line ?? ""}`;

/** Every agent's findings, placed on real changed lines and merged, credit kept. Deterministic, so any step can redo it. */
export function poolFindings(p: Prepared, runs: AgentRun[], env: Env = process.env): Pooled {
  const reviewedSet = new Set(p.collected.reviewed);
  const files = p.diff.filter((d) => reviewedSet.has(d.path));
  const opts = placeOptions(env);
  const merged = mergePlaced(
    runs.filter((r) => r.ok && r.review).map((r) => ({ label: r.label, placed: placeFindings(r.review!, files, { ...opts, maxInline: 1000 }) })),
    1000,
  );
  const lift = (f: Review["findings"][number]): Found => ({ ...f, foundBy: merged.foundBy.get(f) ?? [] });
  const placed: Placed = {
    inline: merged.placed.inline.map(lift),
    summaryOnly: merged.placed.summaryOnly.map(lift),
    minor: merged.placed.minor.map(lift),
    dropped: merged.placed.dropped,
    overCap: 0,
  };
  return { placed, found: [...placed.inline, ...placed.summaryOnly, ...placed.minor] as Found[] };
}

// ------------------------------------------------------------------ verify

export interface VerdictEntry {
  id: string;
  verdict: Verdict;
  severity: Severity;
  reason: string;
  /** The finding this one repeats, when the verifier says they are the same defect. */
  duplicateOf?: string;
}

export interface VerifyRun {
  model: string;
  ok: boolean;
  error?: string;
  verdicts: VerdictEntry[];
  usage: Usage;
  costUsd: number | null;
  /** Findings that were not checked because there were too many. */
  unchecked: number;
}

/** The findings worth a verifier's time: anything that would get a comment or a row as Medium or worse. */
function candidates(pooled: Pooled): Found[] {
  return [...pooled.placed.inline, ...pooled.placed.summaryOnly].filter((f) => f.category !== "bloat") as Found[];
}

export async function verifyFindings(p: Prepared, runs: AgentRun[], deps: StepDeps): Promise<VerifyRun | null> {
  const env = deps.env ?? process.env;
  if (!p.verifier) return null;
  const pooled = poolFindings(p, runs, env);
  const all = candidates(pooled).sort((a, b) => severityRank(a.severity) - severityRank(b.severity));
  const max = posInt(env.VERIFY_MAX_FINDINGS, 25);
  const checked = all.slice(0, max);
  const base: VerifyRun = { model: p.verifier.model, ok: false, verdicts: [], usage: NO_USAGE, costUsd: 0, unchecked: all.length - checked.length };
  if (checked.length === 0) return { ...base, ok: true };
  const provider = providerFromSpec(p.verifier, env);
  if (!provider) return { ...base, error: `No API key for ${p.verifier.provider}.` };

  const paths = new Set(checked.map((f) => f.file));
  const files = p.collected.shown.filter((s) => paths.has(s.path));
  const open = (l: string) => `<<<${p.nonce} ${l}>>>`;
  const close = `<<<${p.nonce} END>>>`;
  const material = buildUserPrompt({
    title: redact(p.pr.title).text,
    description: redact(p.pr.description).text,
    files,
    skipped: [],
    deep: false,
    nonce: p.nonce,
    memory: p.memory.notes,
  });
  const list = checked.map((f, i) =>
    [
      open(`FINDING ${i + 1}`),
      `[${f.severity} ${f.category}] ${f.file}${f.line === null ? "" : `:${f.line} (${f.side})`} - ${f.title}`,
      `Evidence: ${f.evidence}`,
      `Problem: ${f.problem}`,
      `Impact: ${f.impact}`,
      f.exploitScenario ? `Exploit: ${f.exploitScenario}` : "",
      close,
    ]
      .filter(Boolean)
      .join("\n"),
  );
  const user = [material, "", `The ${checked.length} findings to verify:`, ...list, "", p.deep ? "Check the repository with your tools where a finding depends on code you were not shown. Then answer." : ""].join("\n");

  let access: Access | null = null;
  try {
    let tools: ReturnType<typeof toolBox> | undefined;
    if (p.deep) {
      access = await openRepository(deps.host, p, env);
      tools = toolBox(access, {}, env);
    }
    const asked = await askJson(provider, {
      system: VERIFIER_SYSTEM,
      user,
      schema: OUTPUT.verify,
      parse: (raw) => parseJson(raw, Verification, "verdicts"),
      maxOutputTokens: Math.min(limits(env).maxOutputTokens, 12_000),
      signal: deps.signal,
      tools,
    });
    const verdicts: VerdictEntry[] = [];
    for (const v of asked.value.verdicts) {
      const f = checked[v.id - 1];
      if (!f) continue;
      const same = v.duplicateOf ? checked[v.duplicateOf - 1] : undefined;
      verdicts.push({
        id: findingId(f),
        verdict: v.verdict,
        severity: v.severity,
        reason: v.reason.slice(0, 600),
        ...(same && same !== f ? { duplicateOf: findingId(same) } : {}),
      });
    }
    return { ...base, ok: true, model: asked.model, verdicts, usage: asked.usage, costUsd: usageCostUsd(asked.model, asked.usage, env) };
  } catch (err) {
    if (err instanceof Error && err.name === "AbortError") throw err;
    return { ...base, error: err instanceof ProviderError || err instanceof ReviewError ? err.message : "The verifier failed unexpectedly." };
  } finally {
    await access?.dispose();
  }
}

// ------------------------------------------------------------------ finish

const worst = (a: Found, b: Found) => severityRank(a.severity) - severityRank(b.severity);
const verdictRank = (v?: Verdict) => (v === "confirmed" ? 0 : v === undefined ? 1 : 2);

/**
 * Folds findings the verifier called the same defect into one, credited to
 * everyone who found it and rated as the worst of them. Expects refuted
 * findings to be gone already: if the kept one was refuted, the next of its
 * group stands in, so a real defect is never lost with it.
 *
 * A dismissal covers the whole group, unless the dismissed finding was rated
 * below the group: answering a small worry never hides a worse one.
 */
export function mergeDuplicates(findings: Found[], duplicateOf: ReadonlyMap<string, string>, isDismissed: (f: Found) => boolean = () => false): { kept: Found[]; merged: number; dismissed: number } {
  const rootOf = (id: string) => {
    const path = [id];
    for (let next = duplicateOf.get(id); next !== undefined; next = duplicateOf.get(next)) {
      // Two findings pointing at each other: settle on one of them, the same from either side.
      if (path.includes(next)) return [...path.slice(path.indexOf(next))].sort()[0];
      path.push(next);
    }
    return path[path.length - 1];
  };
  const groups = new Map<string, Found[]>();
  for (const f of findings) {
    const root = rootOf(findingId(f));
    groups.set(root, [...(groups.get(root) ?? []), f]);
  }
  const kept: Found[] = [];
  let merged = 0;
  let dismissed = 0;
  for (const [root, group] of groups) {
    const severity = [...group].sort(worst)[0].severity;
    merged += group.length - 1;
    if (group.some((f) => severityRank(f.severity) <= severityRank(severity) && isDismissed(f))) {
      dismissed += 1;
      continue;
    }
    // Speak through a finding nobody has answered, or the later memory check would drop the group.
    const open = group.filter((f) => !isDismissed(f));
    const lead = open.find((f) => findingId(f) === root) ?? [...open].sort((a, b) => worst(a, b) || verdictRank(a.verdict) - verdictRank(b.verdict))[0];
    kept.push(group.length === 1 ? lead : { ...lead, severity, foundBy: unique([lead, ...group].flatMap((f) => f.foundBy), 20) });
  }
  return { kept, merged, dismissed };
}

/**
 * Applies the verifier's verdicts, the comment cap, and every kind of memory,
 * then renders the result. Pure: the same inputs always give the same comments.
 */
export function finishReview(p: Prepared, runs: AgentRun[], verification: VerifyRun | null, env: Env = process.env): ReviewResult {
  const opts = placeOptions(env);
  const floor = severityRank(opts.minSeverity);
  const pooled = poolFindings(p, runs, env);
  const ok = runs.filter((r) => r.ok && r.review);
  if (ok.length === 0) {
    const first = runs.find((r) => r.error)?.error;
    throw new ProviderError(first ?? "The model did not answer.", 502);
  }

  // Verdicts.
  const byId = new Map((verification?.verdicts ?? []).map((v) => [v.id, v]));
  const refuted: Found[] = [];
  const judge = (f: Found): Found | null => {
    const v = byId.get(findingId(f));
    if (!v) return f;
    if (v.verdict === "refuted") {
      refuted.push({ ...f, verdict: "refuted", verdictReason: v.reason });
      return null;
    }
    return { ...f, severity: v.severity, verdict: v.verdict, verdictReason: v.reason };
  };

  const standing = [...pooled.placed.inline, ...pooled.placed.summaryOnly].map((f) => judge(f as Found)).filter((f): f is Found => f !== null);
  // Several agents often report one defect: one comment for it, credited to all of them.
  const duplicateOf = new Map([...byId.values()].flatMap((v) => (v.duplicateOf ? [[v.id, v.duplicateOf] as const] : [])));
  const answered: AnsweredKey[] = [...p.answered, ...p.memory.dismissed];
  const folded = mergeDuplicates(standing, duplicateOf, (f) => isAnswered(f, answered));
  const main = folded.kept;
  const minor = [...(pooled.placed.minor as Found[])];
  const inlineCandidates: Found[] = [];
  const summaryOnly: Found[] = [];
  for (const f of main) {
    if (f.category !== "bloat" && severityRank(f.severity) > floor) minor.push(f);
    else if (f.line === null) summaryOnly.push(f);
    else inlineCandidates.push(f);
  }
  // Worst first, confirmed before unverified before unsure, then the ones more reviewers agreed on.
  inlineCandidates.sort((a, b) => worst(a, b) || verdictRank(a.verdict) - verdictRank(b.verdict) || b.foundBy.length - a.foundBy.length);
  const inline = inlineCandidates.slice(0, opts.maxInline);
  const overflow = inlineCandidates.slice(opts.maxInline);
  let placed: Placed = { inline, summaryOnly: [...summaryOnly, ...overflow], minor, dropped: pooled.placed.dropped, overCap: overflow.length };

  // The team's answers: replies on this pull request, and dismissals from earlier ones.
  const before = placed.inline.length + placed.summaryOnly.length + placed.minor.length;
  placed = dropAnswered(placed, answered).placed;
  const remembered = folded.dismissed + before - (placed.inline.length + placed.summaryOnly.length + placed.minor.length);

  // One review out of many.
  const lead = (ok.find((r) => r.specialist === "correctness") ?? ok.find((r) => r.specialist === "generalist") ?? ok[0]).review!;
  const failures = runs.filter((r) => !r.ok);
  const bloatRuns = ok.filter((r) => r.specialist === "bloat" || r.specialist === "generalist");
  const combined: Review = {
    ...lead,
    summary: p.triage?.summary && !lead.summary ? p.triage.summary : lead.summary,
    recommendedTests: unique(ok.flatMap((r) => r.review!.recommendedTests), 8),
    limitations: unique(
      [
        ...ok.flatMap((r) => r.review!.limitations),
        ...failures.map((f) => `${f.label} did not complete its review: ${f.error ?? "unknown error"}`),
        ...(verification && !verification.ok ? [`The verifier did not run (${verification.error}), so findings are unverified.`] : []),
        ...(verification?.unchecked ? [`${verification.unchecked} finding${verification.unchecked === 1 ? " was" : "s were"} not verified, to keep the review's cost down.`] : []),
      ],
      14,
    ),
  };

  let usage = NO_USAGE;
  for (const r of runs) usage = addUsage(usage, r.usage);
  if (p.triage) usage = addUsage(usage, p.triage.usage);
  if (verification) usage = addUsage(usage, verification.usage);
  const costs = [
    ...runs.filter((r) => r.ok).map((r) => r.costUsd),
    ...(p.triage ? [usageCostUsd(p.triage.model, p.triage.usage, env)] : []),
    ...(verification?.ok ? [verification.costUsd] : []),
  ];
  // A total is only honest when every model that ran has a known price.
  const cost = costs.every((x) => x !== null) ? costs.reduce<number>((n, x) => n + (x as number), 0) : null;

  const deepRuns = ok.filter((r) => r.deep);
  const deep: RepoToolStats | undefined = p.deep
    ? deepRuns.reduce<RepoToolStats>(
        (s, r) => ({ lookups: s.lookups + r.deep!.lookups, filesRead: Math.max(s.filesRead, r.deep!.filesRead), exhausted: s.exhausted || r.deep!.exhausted, whole: (s.whole ?? true) && (r.deep!.whole ?? true) }),
        { lookups: 0, filesRead: 0, exhausted: false, whole: deepRuns.length ? true : undefined },
      )
    : undefined;

  const models = unique(ok.map((r) => r.model), 6);
  const model = verification?.ok ? `${models.join(" + ")}, verified by ${verification.model}` : models.join(" + ");
  const verified = (v: Verdict) => (verification?.verdicts ?? []).filter((x) => x.verdict === v).length;
  const counts = { confirmed: verified("confirmed"), refuted: refuted.length, uncertain: verified("uncertain") };

  const agents: AgentSummary[] = runs.map((r) => ({
    key: r.key,
    label: r.label,
    model: r.model,
    findings: r.review?.findings.length ?? 0,
    costUsd: r.costUsd,
    ...(r.error ? { error: r.error } : {}),
    ...(r.deep ? { deep: r.deep } : {}),
  }));
  const team: TeamLine[] = p.classic
    ? []
    : [
        ...agents.map((a) => ({ label: a.label, model: a.model, detail: a.error ? `did not finish: ${a.error}` : `${a.findings} finding${a.findings === 1 ? "" : "s"}` })),
        ...(verification
          ? [{ label: "Verifier", model: verification.model, detail: verification.ok ? `${counts.confirmed} confirmed, ${counts.refuted} refuted and dropped, ${counts.uncertain} unsure${folded.merged ? `, ${folded.merged} repeat${folded.merged === 1 ? "" : "s"} merged` : ""}` : `did not finish: ${verification.error}` }]
          : []),
      ];

  // Credit is shown when more than one reviewer could have found something.
  const showCredit = !p.classic || ok.length > 1;
  const summary = renderSummary({
    review: combined,
    placed,
    totals: totals(p.diff),
    reviewedCommit: p.pr.head,
    reviewedFiles: p.collected.reviewed.length,
    eligibleFiles: p.collected.eligible,
    skipped: p.collected.skipped,
    redactions: p.collected.redactions,
    model,
    costUsd: cost,
    inputTokens: usage.inputTokens,
    outputTokens: usage.outputTokens,
    requestedBy: p.requestedBy,
    largeChangeLines: largeChangeLines(env),
    bloatLines: bloatRuns.length ? Math.round(bloatRuns.reduce((n, r) => n + r.review!.bloatLines, 0) / bloatRuns.length) : 0,
    deep,
    answered: p.answered.length,
    remembered,
    memoryNotes: p.memory.notes.length,
    command: p.command,
    team,
  });

  const findings: ReviewResult["findings"] = [
    ...(placed.inline as Found[]).map((f) => ({ finding: f, placement: "inline" as const })),
    ...(placed.summaryOnly as Found[]).map((f) => ({ finding: f, placement: "summary" as const })),
    ...(placed.minor as Found[]).map((f) => ({ finding: f, placement: "minor" as const })),
    ...refuted.map((f) => ({ finding: f, placement: "refuted" as const })),
  ];

  return {
    pullRequest: { title: p.pr.title, url: p.pr.url, author: p.pr.author, head: p.pr.head, sourceBranch: p.pr.sourceBranch, destinationBranch: p.pr.destinationBranch, state: p.pr.state },
    summary,
    inline: (placed.inline as Found[]).map((f) => ({
      file: f.file,
      line: f.line as number,
      side: f.side,
      severity: f.severity,
      body: renderInline(f, showCredit ? f.foundBy : undefined, verification?.ok ? verification.model : undefined),
    })),
    model,
    provider: unique(ok.map((r) => r.label), 8).join(", "),
    costUsd: cost,
    inputTokens: usage.inputTokens,
    outputTokens: usage.outputTokens,
    seconds: Math.round((Date.now() - p.started) / 100) / 10,
    deep,
    agents,
    verifier: verification ? { model: verification.model, ...counts, ...(folded.merged ? { merged: folded.merged } : {}), ...(verification.error ? { error: verification.error } : {}) } : undefined,
    findings,
    memoryUsed: p.memory.notes.length,
  };
}

// ------------------------------------------------------------------ all in one process

/** The whole review in this process: for previews, tests, and deployments without a job queue. */
export async function runAgents(o: RunOptions): Promise<ReviewResult> {
  const env = o.env ?? process.env;
  const prepared = await prepareReview(o);
  const deps: StepDeps = { host: o.host, signal: o.signal, env };
  const runs = await Promise.all(prepared.tasks.map((t) => runAgentTask(prepared, t, deps)));
  if (!runs.some((r) => r.ok)) throw new ProviderError(runs.find((r) => r.error)?.error ?? "The model did not answer.", 502);
  const verification = await verifyFindings(prepared, runs, deps);
  return finishReview(prepared, runs, verification, env);
}
