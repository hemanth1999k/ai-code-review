import type { CodeHost, HostComment, PullRef, PullRequest } from "../src/lib/hosts/types";

/**
 * A code host made of a fixture: a pull request held in memory, with a
 * before and after for each file. Used by the eval and by tests, so the real
 * engine runs end to end without a network.
 */
export interface FixtureFile {
  /** Absent for an added file. */
  before?: string;
  /** Absent for a deleted file. */
  after?: string;
}

export interface Fixture {
  id: string;
  title: string;
  description?: string;
  /** Files the pull request changes. */
  files: Record<string, FixtureFile>;
  /** Other files in the repository, unchanged, for deep reviews. */
  context?: Record<string, string>;
  /** The defects a good review finds. Empty for a clean pull request. */
  expected: Expected[];
}

export interface Expected {
  file: string;
  /** A piece of the changed line the defect is on. */
  lineContains: string;
  category: "security" | "correctness" | "reliability" | "performance" | "testing";
  /** Other areas the same defect can fairly be filed under, e.g. a race that lets money be spent twice is also a security bug. */
  also?: Expected["category"][];
  cwe?: string;
  note: string;
}

/** A minimal line diff (LCS) as one unified-diff hunk per file, with full context. */
export function unifiedDiff(path: string, before: string | undefined, after: string | undefined): string {
  const a = before === undefined ? [] : before.split("\n");
  const b = after === undefined ? [] : after.split("\n");
  const n = a.length;
  const m = b.length;
  const dp: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i -= 1) for (let j = m - 1; j >= 0; j -= 1) dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
  const out: string[] = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      out.push(` ${a[i]}`);
      i += 1;
      j += 1;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      out.push(`-${a[i]}`);
      i += 1;
    } else {
      out.push(`+${b[j]}`);
      j += 1;
    }
  }
  while (i < n) out.push(`-${a[i++]}`);
  while (j < m) out.push(`+${b[j++]}`);
  const oldName = before === undefined ? "/dev/null" : `a/${path}`;
  const newName = after === undefined ? "/dev/null" : `b/${path}`;
  return [`diff --git a/${path} b/${path}`, `--- ${oldName}`, `+++ ${newName}`, `@@ -${n ? 1 : 0},${n} +${m ? 1 : 0},${m} @@`, ...out].join("\n");
}

export function fixtureHost(fx: Fixture): CodeHost {
  const head = "f".repeat(40);
  const after = (p: string) => fx.files[p]?.after ?? fx.context?.[p] ?? null;
  const all = () => [...new Set([...Object.keys(fx.context ?? {}), ...Object.entries(fx.files).filter(([, f]) => f.after !== undefined).map(([p]) => p)])].sort();
  const pr: PullRequest = { title: fx.title, description: fx.description ?? "", state: "OPEN", author: "eval", url: `https://example.invalid/pr/${fx.id}`, head, sourceBranch: "feature", destinationBranch: "main" };
  const comments: HostComment[] = [];
  const unused = async () => {
    throw new Error("not used in the eval");
  };
  return {
    id: "github",
    label: "Fixture",
    configured: () => true,
    hidesHtmlComments: true,
    getRepo: async () => ({ name: fx.id, url: pr.url }),
    getPullRequest: async () => pr,
    getDiff: async () => Object.entries(fx.files).map(([p, f]) => unifiedDiff(p, f.before, f.after)).join("\n"),
    getFileAt: async (_r: unknown, _c: string, p: string) => after(p),
    listFiles: async (_r: unknown, _c: string, dir: string) => ({ files: all().filter((p) => !dir || p.startsWith(`${dir}/`)).map((p) => ({ path: p, size: (after(p) ?? "").length })), truncated: false }),
    gitAccess: () => null,
    listComments: async () => comments,
    createSummary: unused,
    updateSummary: unused,
    createInline: unused,
    deleteInline: unused,
    canWrite: async () => true,
    isEnabled: async () => false,
    enable: unused,
    disable: unused,
    signatureHeader: "x-hub-signature-256",
    readEvent: () => ({ kind: "ignore", reason: "fixture" }),
  } as unknown as CodeHost;
}

export const fixtureRef = (fx: Fixture): PullRef => ({ host: "github", owner: "eval", repo: fx.id, number: 1 });
