import type { Found } from "../src/lib/engine/contract";
import type { Expected, Fixture } from "./fixture-host";

/**
 * Scores one review of one fixture. A reported finding (inline or in the
 * summary; never refuted ones or minor notes) is a true positive when it is in
 * the expected file, in a compatible area, and points at the expected line
 * (by line number or by quoting it). Anything else reported is a false
 * positive; anything expected and not found is a false negative.
 */
const GROUPS: Record<string, string> = { security: "security", correctness: "correctness", testing: "correctness", reliability: "ops", performance: "ops" };
const norm = (s: string) => s.replace(/\s+/g, " ").trim().toLowerCase();

export interface CaseScore {
  id: string;
  tp: number;
  fp: number;
  fn: number;
  missed: string[];
  falseAlarms: string[];
}

function lineText(fx: Fixture, file: string, line: number | null): string {
  if (line === null) return "";
  const text = fx.files[file]?.after ?? "";
  return text.split("\n")[line - 1] ?? "";
}

export function matches(fx: Fixture, e: Expected, f: Found): boolean {
  if (f.file !== e.file) return false;
  const group = (c: string) => GROUPS[c] ?? c;
  if (![e.category, ...(e.also ?? [])].some((c) => group(c) === group(f.category))) return false;
  const want = norm(e.lineContains);
  const at = norm(lineText(fx, f.file, f.side === "new" ? f.line : null));
  return (at !== "" && (at.includes(want) || want.includes(at))) || norm(f.evidence).includes(want) || want.includes(norm(f.evidence));
}

export function scoreCase(fx: Fixture, reported: Found[]): CaseScore {
  const used = new Set<number>();
  let tp = 0;
  const missed: string[] = [];
  for (const e of fx.expected) {
    const i = reported.findIndex((f, k) => !used.has(k) && matches(fx, e, f));
    if (i === -1) missed.push(e.note);
    else {
      used.add(i);
      tp += 1;
    }
  }
  // A second finding on an expected defect is a duplicate, not a false alarm.
  const falseAlarms = reported.filter((f, k) => !used.has(k) && !fx.expected.some((e) => matches(fx, e, f))).map((f) => `${f.file}:${f.line ?? "-"} [${f.category}] ${f.title}`);
  return { id: fx.id, tp, fp: falseAlarms.length, fn: missed.length, missed, falseAlarms };
}

export interface Totals {
  tp: number;
  fp: number;
  fn: number;
  precision: number | null;
  recall: number | null;
  f1: number | null;
}

export function totalsOf(cases: CaseScore[]): Totals {
  const tp = cases.reduce((n, c) => n + c.tp, 0);
  const fp = cases.reduce((n, c) => n + c.fp, 0);
  const fn = cases.reduce((n, c) => n + c.fn, 0);
  const precision = tp + fp ? tp / (tp + fp) : null;
  const recall = tp + fn ? tp / (tp + fn) : null;
  const f1 = precision !== null && recall !== null && precision + recall > 0 ? (2 * precision * recall) / (precision + recall) : null;
  return { tp, fp, fn, precision, recall, f1 };
}
