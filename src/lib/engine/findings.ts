import { severityRank, type Finding, type Review, type Severity } from "./contract";
import type { DiffFile } from "./diff";

/**
 * Decides what the model's findings turn into. A finding becomes an inline
 * comment only when it names a reviewed file and a line that really changed.
 * A finding that is real but has no such line goes in the summary. Duplicates
 * and anything below the severity floor are dropped.
 */
export interface Placed {
  inline: Finding[];
  summaryOnly: Finding[];
  /** Below the severity floor: listed in the summary's table, never commented inline. */
  minor: Finding[];
  /** How many were dropped as duplicates or for naming a file that was not reviewed. */
  dropped: number;
  /** Inline findings moved to the summary because the comment cap was reached. */
  overCap: number;
}

export interface PlaceOptions {
  minSeverity?: Severity;
  maxInline?: number;
}

/** Just enough of an earlier, answered finding to recognise it coming back. */
export interface AnsweredKey {
  file: string;
  line: number | null;
  category: string | null;
  title: string | null;
}

const norm = (s: string) => s.toLowerCase().replace(/\s+/g, " ").trim();

/** Stable across re-runs and line shifts: no line number in it. */
export const fingerprintKey = (f: Pick<Finding, "file" | "category" | "title">) => `${f.file}|${f.category}|${norm(f.title)}`;

function anchor(f: Finding, file: DiffFile): Finding | null {
  const changed = file.lines.filter((l) => l.kind !== "ctx");
  const hit = changed.find((l) => (f.side === "new" ? l.kind === "add" && l.newLine === f.line : l.kind === "del" && l.oldLine === f.line));
  if (hit) return f;

  // The model often gets the code right and the number wrong. If its quoted
  // evidence matches exactly one changed line, use that line.
  const needle = norm(f.evidence);
  if (needle.length >= 6) {
    const matches = changed.filter((l) => {
      const hay = norm(l.text);
      return hay.length >= 6 && (hay.includes(needle) || needle.includes(hay));
    });
    if (matches.length === 1) {
      const m = matches[0];
      return m.kind === "add" ? { ...f, side: "new", line: m.newLine } : { ...f, side: "old", line: m.oldLine };
    }
  }
  return null;
}

/**
 * True when a finding is one the team already replied to: the same file, and
 * either the same title or the same kind of issue within a few lines.
 */
export function isAnswered(f: Finding, answered: AnsweredKey[]): boolean {
  return answered.some((a) => {
    if (a.file !== f.file) return false;
    if (a.title && norm(a.title) === norm(f.title)) return true;
    return a.category === f.category && a.line !== null && f.line !== null && Math.abs(a.line - f.line) <= 3;
  });
}

/** Removes findings the team already answered, and says how many went. */
export function dropAnswered(placed: Placed, answered: AnsweredKey[]): { placed: Placed; removed: number } {
  if (answered.length === 0) return { placed, removed: 0 };
  const keep = (f: Finding) => !isAnswered(f, answered);
  const next: Placed = { ...placed, inline: placed.inline.filter(keep), summaryOnly: placed.summaryOnly.filter(keep), minor: placed.minor.filter(keep) };
  const count = (p: Placed) => p.inline.length + p.summaryOnly.length + p.minor.length;
  return { placed: next, removed: count(placed) - count(next) };
}

export function placeFindings(review: Review, files: DiffFile[], opts: PlaceOptions = {}): Placed {
  const floor = severityRank(opts.minSeverity ?? "medium");
  const cap = opts.maxInline ?? 10;
  const byPath = new Map(files.map((f) => [f.path, f]));
  const seen = new Set<string>();
  const out: Placed = { inline: [], summaryOnly: [], minor: [], dropped: 0, overCap: 0 };

  // Worst first, so the cap keeps the findings that matter most.
  const ordered = [...review.findings].sort((a, b) => severityRank(a.severity) - severityRank(b.severity));

  for (const f of ordered) {
    const file = byPath.get(f.file);
    const key = fingerprintKey(f);
    if (!file || seen.has(key)) {
      out.dropped += 1;
      continue;
    }
    seen.add(key);
    const placed = f.line === null ? null : anchor(f, file);
    if (f.category === "bloat") {
      // Unneeded code is worth a row in the table, never a comment on the line,
      // so it cannot crowd out a real defect. Always low, whatever the model said.
      out.minor.push({ ...(placed ?? { ...f, line: null }), severity: "low" });
    } else if (severityRank(f.severity) > floor) {
      // Too minor for its own comment, but still worth a row in the summary.
      out.minor.push(placed ?? { ...f, line: null });
    } else if (!placed) {
      out.summaryOnly.push({ ...f, line: null });
    } else if (out.inline.length >= cap) {
      out.summaryOnly.push(placed);
      out.overCap += 1;
    } else {
      out.inline.push(placed);
    }
  }
  return out;
}
