import { SEVERITIES, type Finding, type Found, type Review, type Severity } from "./contract";
import type { DiffTotals } from "./diff";
import type { Placed } from "./findings";

/**
 * Turns a checked review into the text that gets posted. Model text is never trusted
 * here either: mentions are defused so nobody gets pinged, images and links are
 * removed so a comment cannot load a remote address, and everything is capped.
 *
 * Bitbucket joins lines that are not separated by a blank line, and a list or
 * table only renders with a blank line before it, so every block below is its
 * own paragraph.
 */
const clip = (s: string, max: number) => (s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s);

export function safe(text: string, max = 400): string {
  return clip(
    text
      .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")   // images
      .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")    // links
      .replace(/<[^>]+>/g, "")                     // raw html
      .replace(/@/g, "@​")                    // mentions
      .replace(/\s+/g, " ")
      .trim(),
    max,
  );
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** Bitbucket strips colour and HTML, so severity is shown with an emoji. */
export const SEVERITY_ICON: Record<Severity, string> = { critical: "🔴", high: "🟠", medium: "🟡", low: "🔵" };

const label = (sev: Severity) => `${SEVERITY_ICON[sev]} ${cap(sev)}`;

/** Text safe for a table cell: a pipe would break the columns. */
const cell = (text: string, max: number) => safe(text, max).replace(/\|/g, "/");

/** "live.ts:131", or just the file when the finding has no single line. */
const where = (f: Finding) => {
  const name = f.file.split("/").pop() || f.file;
  return `\`${clip(name, 60)}${f.line === null ? "" : `:${f.line}`}\``;
};

/** 9600 -> "9.6k". */
export const kilo = (n: number) => (n >= 1000 ? `${(n / 1000).toFixed(1).replace(/\.0$/, "")}k` : String(n));

/** "a", "a and b", "a, b and c". */
const and = (items: string[]) => (items.length <= 1 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`);

/**
 * One inline comment. The first two blocks (severity and area, then the title)
 * are read back on the next run to recognise the finding, so their shape is fixed.
 */
export function renderInline(f: Finding & Partial<Pick<Found, "verdict" | "verdictReason">>, foundBy?: string[], verifiedBy?: string): string {
  const parts = [
    `**${label(f.severity)} · ${cap(f.category)}**`,
    `**${safe(f.title, 120)}**`,
    `**Problem:** ${safe(f.problem, 600)}`,
    `**Impact:** ${safe(f.impact, 600)}`,
  ];
  if (f.exploitScenario) parts.push(`**Exploit:** ${safe(f.exploitScenario, 500)}`);
  parts.push(`**Fix:** ${safe(f.fix, 600)}`);
  const tags: string[] = [];
  if (f.cwe && /^CWE-\d{1,5}$/i.test(f.cwe)) tags.push(f.cwe.toUpperCase());
  if (foundBy && foundBy.length) tags.push(`found by ${and(foundBy)}`);
  if (f.verdict === "confirmed") tags.push(`✔ confirmed${verifiedBy ? ` by ${safe(verifiedBy, 40)}` : ""}${f.verdictReason ? `: ${safe(f.verdictReason, 240)}` : ""}`);
  if (f.verdict === "uncertain") tags.push(`⚠ not confirmed${f.verdictReason ? `: ${safe(f.verdictReason, 240)}` : ""}`);
  if (tags.length) parts.push(`_${cap(tags.join(" · "))}_`);
  return parts.join("\n\n");
}

/** One member of the review team, for the summary. */
export interface TeamLine {
  label: string;
  model: string;
  detail: string;
}

/** "Size: 14 files changed, +412 / −96 lines", counted from the diff, never by the model. */
export function sizeLine(t: DiffTotals): string {
  return `Size: ${t.files} file${t.files === 1 ? "" : "s"} changed, +${t.added} / −${t.removed} lines`;
}

export const isLargeChange = (t: DiffTotals, threshold: number) => t.added + t.removed > threshold;

export interface SummaryInput {
  review: Review;
  placed: Placed;
  totals: DiffTotals;
  reviewedCommit: string;
  reviewedFiles: number;
  eligibleFiles: number;
  skipped: { file: string; reason: string }[];
  redactions: number;
  model: string;
  costUsd: number | null;
  inputTokens?: number;
  outputTokens?: number;
  requestedBy: string;
  largeChangeLines?: number;
  /** The models' estimate of added lines the change does not need. */
  bloatLines?: number;
  /** Set when the review looked beyond the diff. */
  deep?: { lookups: number; filesRead: number; exhausted: boolean; whole?: boolean };
  /** Earlier findings with replies under them, left alone and not raised again. */
  answered?: number;
  /** Findings dropped because the team answered or dismissed them before. */
  remembered?: number;
  /** Team memory notes the reviewers were given. */
  memoryNotes?: number;
  /** The agents that reviewed, and the verifier. Empty for a single reviewer. */
  team?: TeamLine[];
  /** How people ask for a review, for the hint about a deeper one. */
  command?: string;
}

/** "Bloat: about 60 of 400 added lines look unnecessary (15%)". An estimate, and it says so. */
export function bloatLine(s: Pick<SummaryInput, "bloatLines" | "totals" | "placed" | "deep" | "command">): string | null {
  const findings = s.placed.minor.filter((f) => f.category === "bloat").length;
  const lines = Math.min(Math.max(0, Math.round(s.bloatLines ?? 0)), s.totals.added);
  if (findings === 0 && lines === 0) return null;
  const scope = s.deep ? (s.deep.whole === false ? "checked against part of the repository" : "checked against the rest of the repository") : `judged from the changed files only; \`${s.command ?? "/ai-review"} deep\` checks the rest of the repository`;
  if (lines === 0) return `**Bloat:** ${findings} note${findings === 1 ? "" : "s"} in the table (${scope}).`;
  const pct = s.totals.added ? Math.round((lines / s.totals.added) * 100) : 0;
  return `**Bloat:** about ${lines} of ${s.totals.added} added lines look unnecessary (${pct}%). An estimate, ${scope}.`;
}

export function verdict(placed: Placed): string {
  const main = [...placed.inline, ...placed.summaryOnly];
  if (main.some((f) => f.severity === "critical" || f.severity === "high")) return "Changes recommended";
  if (main.length) return "Worth a look";
  if (placed.minor.length) return "Minor notes only";
  return "No issues found";
}

const VERDICT_ICON: Record<string, string> = {
  "Changes recommended": "🔴",
  "Worth a look": "🟡",
  "Minor notes only": "🔵",
  "No issues found": "✅",
};

/** The model's summary, one point per line, as list items. */
export function points(summary: string): string[] {
  return summary
    .split("\n")
    .map((l) => safe(l.replace(/^\s*(?:[-*•]|\d+[.)])\s+/, ""), 300))
    .filter(Boolean)
    .slice(0, 5);
}

const list = (items: string[]) => items.map((i) => `- ${i}`).join("\n");

export function renderSummary(s: SummaryInput): string {
  const worstFirst = (a: Finding, b: Finding) => SEVERITIES.indexOf(a.severity) - SEVERITIES.indexOf(b.severity);
  const all = [...s.placed.inline, ...s.placed.summaryOnly, ...s.placed.minor].sort(worstFirst);
  const count = (sev: Severity) => all.filter((f) => f.severity === sev).length;
  const v = verdict(s.placed);

  const blocks: string[] = [
    `### AI Code Review: ${VERDICT_ICON[v]} ${v}`,
    [
      `| ${SEVERITIES.map(label).join(" | ")} |`,
      `|${SEVERITIES.map(() => ":-:").join("|")}|`,
      `| ${SEVERITIES.map(count).join(" | ")} |`,
    ].join("\n"),
  ];

  const said = points(s.review.summary);
  if (said.length) blocks.push("**What this pull request does**", list(said));

  if (all.length) {
    blocks.push(
      "**Issues**",
      [
        "| # | Severity | Area | Where | Issue |",
        "|:-:|---|---|---|---|",
        ...all.map((f, i) => `| ${i + 1} | ${label(f.severity)} | ${cap(f.category)} | ${where(f)} | ${cell(f.title, 120)} |`),
      ].join("\n"),
    );
    if (s.placed.inline.length) blocks.push(`_Issues rated ${SEVERITY_ICON.medium} Medium or worse also have a comment on the line._`);
  }

  // A finding with no single line has no inline comment, so its detail goes here.
  if (s.placed.summaryOnly.length) {
    blocks.push(
      "**Details for issues not tied to one line**",
      list(s.placed.summaryOnly.map((f) => `**#${all.indexOf(f) + 1}** ${safe(f.problem, 300)} **Fix:** ${safe(f.fix, 240)}`)),
    );
  }

  const bloat = bloatLine(s);
  if (bloat) blocks.push(bloat);

  if (s.team && s.team.length) {
    blocks.push("**Review team**", list(s.team.map((t) => `${safe(t.label, 60)} · \`${safe(t.model, 50)}\` · ${safe(t.detail, 160)}`)));
  }

  if (s.memoryNotes || (s.remembered && s.remembered > (s.answered ?? 0))) {
    const bits: string[] = [];
    if (s.memoryNotes) bits.push(`${s.memoryNotes} note${s.memoryNotes === 1 ? "" : "s"} from this team's memory were given to the reviewers`);
    const fromMemory = (s.remembered ?? 0) - (s.answered ?? 0);
    if (fromMemory > 0) bits.push(`${fromMemory} finding${fromMemory === 1 ? " was" : "s were"} left out because the team dismissed ${fromMemory === 1 ? "it" : "them"} on an earlier pull request`);
    blocks.push(`🧠 ${cap(bits.join("; "))}.`);
  }

  if (s.answered) {
    blocks.push(`💬 ${s.answered} earlier issue${s.answered === 1 ? " has" : "s have"} replies. ${s.answered === 1 ? "It was" : "They were"} left in place and not raised again.`);
  }

  if (isLargeChange(s.totals, s.largeChangeLines ?? 800)) {
    blocks.push("⚠️ This is a large change. Consider splitting it; a smaller pull request gets a closer review.");
  }

  if (s.review.recommendedTests.length) {
    blocks.push("**Suggested tests**", list(s.review.recommendedTests.slice(0, 6).map((t) => safe(t, 240))));
  }

  const limits = s.review.limitations.map((l) => safe(l, 400));
  if (s.redactions) limits.push(`${s.redactions} value${s.redactions === 1 ? "" : "s"} that looked like secrets were hidden from the model.`);
  if (s.placed.overCap) limits.push(`${s.placed.overCap} issue${s.placed.overCap === 1 ? " is" : "s are"} only in the table, to keep the comment count down.`);
  if (s.deep?.exhausted) limits.push("The deep review used up its lookups before it finished checking the rest of the repository.");
  if (s.deep?.whole === false) limits.push("The repository could not be copied for a full search (it is too large, or its branch moved during the review), so the deep review read a limited number of files one at a time. A clean result here is weaker than usual.");
  if (limits.length) blocks.push("**What this review couldn't check**", list(limits));

  if (s.skipped.length) {
    const shown = s.skipped.slice(0, 8).map((x) => `\`${clip(x.file, 80)}\` (${x.reason})`).join(", ");
    blocks.push(`Skipped: ${shown}${s.skipped.length > 8 ? `, and ${s.skipped.length - 8} more` : ""}`);
  }

  const meta = [
    `\`${s.reviewedCommit.slice(0, 12)}\``,
    `${s.reviewedFiles} of ${s.eligibleFiles} files reviewed`,
    `+${s.totals.added} / −${s.totals.removed} lines`,
    safe(s.model, 60),
  ];
  if (s.deep) meta.push(`deep: ${s.deep.lookups} lookup${s.deep.lookups === 1 ? "" : "s"}, ${s.deep.whole === false ? `${s.deep.filesRead} other file${s.deep.filesRead === 1 ? "" : "s"} read` : "whole repository searched"}`);
  if (s.inputTokens !== undefined && s.outputTokens !== undefined) meta.push(`${kilo(s.inputTokens)} in / ${kilo(s.outputTokens)} out tokens`);
  if (s.costUsd !== null) meta.push(`$${s.costUsd.toFixed(s.costUsd < 0.1 ? 3 : 2)}`);
  meta.push(`asked by ${safe(s.requestedBy, 80)}`);

  blocks.push("---", meta.join(" · "), "_No issues found does not mean the change is defect-free._");
  return blocks.join("\n\n");
}
