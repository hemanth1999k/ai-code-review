import { describe, expect, it } from "vitest";

import { parseReview, type Finding } from "@/lib/engine/contract";
import { usageCostUsd } from "@/lib/engine/cost";
import { parseDiff } from "@/lib/engine/diff";
import { dropAnswered, isAnswered, placeFindings } from "@/lib/engine/findings";
import { buildUserPrompt, DEEP_SYSTEM_PROMPT, SYSTEM_PROMPT } from "@/lib/engine/prompt";
import { bloatLine, renderInline, renderSummary } from "@/lib/engine/render";
import { cleanPath, repoTools, REPO_TOOL_SPECS, type RepoReader } from "@/lib/engine/repo-tools";
import { readFinding } from "@/lib/publish";

const f = (over: Partial<Finding> = {}): Finding => ({
  severity: "medium", category: "correctness", file: "src/pay.ts", line: 2, side: "new",
  title: "Retry charges twice", evidence: "return charge(order);", problem: "p", impact: "i", fix: "x", ...over,
});
const DIFF = ["diff --git a/src/pay.ts b/src/pay.ts", "--- a/src/pay.ts", "+++ b/src/pay.ts", "@@ -1,2 +1,3 @@", " const a = 1;", "+return charge(order);", "+const unused = 2;", " done();"].join("\n");
const files = parseDiff(DIFF);
const totals = { files: 1, added: 400, removed: 10 };
const noneP = { inline: [], summaryOnly: [], minor: [], dropped: 0, overCap: 0 };

describe("bloat", () => {
  it("is always a low row in the table, never a comment on the line", () => {
    const review = { summary: "s", riskLevel: "low" as const, findings: [f({ category: "bloat", severity: "high", line: 3, title: "Unused variable" })], filesReviewed: [], filesSkipped: [], limitations: [], recommendedTests: [], bloatLines: 1 };
    const placed = placeFindings(review, files, { minSeverity: "low" });
    expect(placed.inline).toEqual([]);
    expect(placed.minor).toHaveLength(1);
    expect(placed.minor[0].severity).toBe("low");
  });

  it("is summed up as an estimate that says what it was judged against", () => {
    const minor = [f({ category: "bloat", severity: "low" })];
    expect(bloatLine({ bloatLines: 60, totals, placed: { ...noneP, minor } })).toBe(
      "**Bloat:** about 60 of 400 added lines look unnecessary (15%). An estimate, judged from the changed files only; `/ai-review deep` checks the rest of the repository.",
    );
    expect(bloatLine({ bloatLines: 60, totals, placed: { ...noneP, minor }, deep: { lookups: 3, filesRead: 9, exhausted: false } })).toContain("checked against the rest of the repository");
    // Never more than was added, and silent when there is nothing to say.
    expect(bloatLine({ bloatLines: 9999, totals, placed: { ...noneP, minor } })).toContain("about 400 of 400");
    expect(bloatLine({ bloatLines: 0, totals, placed: noneP })).toBeNull();
    expect(bloatLine({ bloatLines: 0, totals, placed: { ...noneP, minor } })).toContain("1 note in the table");
  });

  it("is part of the contract, defaulting to none when a model leaves it out", () => {
    const base = { summary: "s", riskLevel: "low", findings: [], filesReviewed: [], filesSkipped: [], limitations: [], recommendedTests: [] };
    const without = parseReview(JSON.stringify(base));
    expect(without.ok && without.review.bloatLines).toBe(0);
    const withIt = parseReview(JSON.stringify({ ...base, bloatLines: 12 }));
    expect(withIt.ok && withIt.review.bloatLines).toBe(12);
    expect(parseReview(JSON.stringify({ ...base, bloatLines: -1 })).ok).toBe(false);
    expect(SYSTEM_PROMPT).toContain("Bloat: code this change adds that it does not need.");
  });
});

describe("findings the team already answered", () => {
  const answered = [{ file: "src/pay.ts", line: 12, category: "security", title: "Order id is not checked" }];

  it("are recognised by title, or by the same kind of issue a few lines away", () => {
    expect(isAnswered(f({ title: "order id is NOT  checked", category: "correctness", line: 90 }), answered)).toBe(true);
    expect(isAnswered(f({ title: "Different words", category: "security", line: 14 }), answered)).toBe(true);
    expect(isAnswered(f({ title: "Different words", category: "security", line: 40 }), answered)).toBe(false);
    expect(isAnswered(f({ title: "Different words", category: "performance", line: 12 }), answered)).toBe(false);
    expect(isAnswered(f({ title: "Order id is not checked", file: "src/other.ts" }), answered)).toBe(false);
  });

  it("are taken out of every list", () => {
    const again = f({ category: "security", line: 13 });
    const fresh = f({ category: "performance", line: 13 });
    const out = dropAnswered({ ...noneP, inline: [again, fresh], summaryOnly: [again], minor: [again] }, answered);
    expect(out.removed).toBe(3);
    expect(out.placed.inline).toEqual([fresh]);
    expect(dropAnswered(noneP, []).removed).toBe(0);
  });

  it("can be read back from a posted comment", () => {
    expect(readFinding(`${renderInline(f({ severity: "high", category: "security", title: "Order id is not checked" }))}\n\n<!-- ai-code-review:finding -->`)).toEqual({ category: "security", title: "Order id is not checked" });
    expect(readFinding("something else entirely\n\n`ai-code-review:finding`")).toEqual({ category: null, title: null });
  });

  it("are shown to the model inside the untrusted fence, with the replies", () => {
    const prompt = buildUserPrompt({
      title: "T", description: "", files: [], skipped: [], nonce: "abc123",
      answered: [{ file: "src/pay.ts", line: 12, finding: "Order id is not checked", replies: ["Intentional, the gateway checks it."], category: "security", title: "Order id is not checked" }],
    });
    expect(prompt).toContain("Do not report these again:");
    expect(prompt).toContain("<<<abc123 ANSWERED FINDING 1 at src/pay.ts:12>>>\nOrder id is not checked\nReply: Intentional, the gateway checks it.\n<<<abc123 END>>>");
    expect(buildUserPrompt({ title: "T", description: "", files: [], skipped: [], nonce: "abc123" })).not.toContain("ANSWERED");
  });

  it("are counted in the summary", () => {
    const base = { review: { summary: "s", riskLevel: "low" as const, findings: [], filesReviewed: [], filesSkipped: [], limitations: [], recommendedTests: [], bloatLines: 0 }, placed: noneP, totals, reviewedCommit: "a".repeat(40), reviewedFiles: 1, eligibleFiles: 1, skipped: [], redactions: 0, model: "m", costUsd: null, requestedBy: "Sam" };
    expect(renderSummary({ ...base, answered: 2 })).toContain("💬 2 earlier issues have replies. They were left in place and not raised again.");
    expect(renderSummary({ ...base, answered: 0 })).not.toContain("💬");
    const partial = renderSummary({ ...base, deep: { lookups: 4, filesRead: 31, exhausted: true, whole: false } });
    expect(partial).toContain("deep: 4 lookups, 31 other files read");
    expect(partial).toContain("used up its lookups");
    expect(partial).toContain("could not be copied for a full search");
    const full = renderSummary({ ...base, deep: { lookups: 9, filesRead: 2000, exhausted: false, whole: true } });
    expect(full).toContain("deep: 9 lookups, whole repository searched");
    expect(full).not.toContain("could not be copied");
  });
});

describe("looking through the repository", () => {
  const repo: Record<string, string> = {
    "src/pay.ts": "export function charge(order) {\n  return gateway.charge(order);\n}\n",
    "src/checkout.ts": "import { charge } from './pay';\ncharge(order);\n",
    "src/notes.md": "We call Charge() from checkout.\n",
    "src/logo.png": "binary",
    "src/.env": "API_KEY=sk-proj-abcdefghijklmnopqrstuvwxyz123456",
    "package-lock.json": "charge",
  };
  const reader = (reads: string[] = []): RepoReader => ({
    listFiles: async (dir) => ({ files: Object.keys(repo).filter((p) => !dir || p.startsWith(`${dir}/`)).map((path) => ({ path, size: repo[path].length })), truncated: false }),
    readFile: async (path) => {
      reads.push(path);
      return repo[path] ?? null;
    },
  });
  const limits = { maxLookups: 12, maxFilesRead: 200, deadline: Number.MAX_SAFE_INTEGER, searchFileCap: 100 };

  it("only accepts paths inside the repository", () => {
    expect(cleanPath("./src//pay.ts/")).toBe("src/pay.ts");
    expect(cleanPath("")).toBe("");
    expect(cleanPath("/src")).toBe("src");
    for (const bad of ["../etc/passwd", "src/../../x", "src\\pay.ts", "a\u0000b", 42, null]) expect(cleanPath(bad)).toBeNull();
  });

  it("offers three strict lookups", () => {
    expect(REPO_TOOL_SPECS.map((t) => t.name)).toEqual(["list_files", "search_code", "read_file"]);
    for (const t of REPO_TOOL_SPECS) {
      const s = t.schema as { additionalProperties: boolean; required: string[]; properties: Record<string, unknown> };
      expect(s.additionalProperties).toBe(false);
      expect(s.required).toEqual(Object.keys(s.properties));
    }
    expect(DEEP_SYSTEM_PROMPT).toContain("list_files, search_code and read_file");
    expect(SYSTEM_PROMPT).not.toContain("search_code");
  });

  it("finds callers, ignoring case, and never opens binaries, locks or secret files", async () => {
    const reads: string[] = [];
    const tools = repoTools(reader(reads), limits, 8);
    const out = await tools.run("search_code", { query: "charge(", path: "" });
    expect(out).toContain("src/checkout.ts:2: charge(order);");
    expect(out).toContain("src/pay.ts:1: export function charge(order) {");
    expect(out).toContain("src/notes.md:1: We call Charge() from checkout.");
    expect(out).toContain("Searched 3 files");
    expect(reads.sort()).toEqual(["src/checkout.ts", "src/notes.md", "src/pay.ts"]);
    expect(await tools.run("read_file", { path: "src/.env", start_line: null, end_line: null })).toBe('"src/.env" is not available to the review (may hold secrets).');
    expect(tools.stats()).toEqual({ lookups: 2, filesRead: 3, exhausted: false });

    // Two searches at once over the same folder fetch and count each file once.
    const again: string[] = [];
    const side = repoTools(reader(again), limits, 8);
    await Promise.all([side.run("search_code", { query: "charge", path: "src" }), side.run("search_code", { query: "gateway", path: "src" })]);
    expect(again).toHaveLength(3);
    expect(side.stats().filesRead).toBe(3);
  });

  it("reads a file with line numbers, a range at a time, and fetches it once", async () => {
    const reads: string[] = [];
    const tools = repoTools(reader(reads), limits, 8);
    expect(await tools.run("read_file", { path: "src/pay.ts", start_line: 2, end_line: 2 })).toBe("src/pay.ts, lines 2 to 2 of 4:\n2    return gateway.charge(order);");
    expect(await tools.run("read_file", { path: "src/pay.ts", start_line: null, end_line: null })).toContain("1  export function charge(order) {");
    expect(await tools.run("read_file", { path: "src/missing.ts", start_line: null, end_line: null })).toContain("could not be read");
    expect(reads).toEqual(["src/pay.ts", "src/missing.ts"]);
  });

  it("lists files, and says so when a folder is empty or a path is unusable", async () => {
    const tools = repoTools(reader(), limits, 8);
    expect(await tools.run("list_files", { path: "src" })).toContain("src/checkout.ts (");
    expect(await tools.run("list_files", { path: "nope" })).toContain("Nothing found");
    expect(await tools.run("list_files", { path: "../.." })).toContain("not usable");
    expect(await tools.run("delete_everything", { path: "" })).toContain("no tool called");
  });

  it("stops answering when the lookups, the files or the time run out", async () => {
    const byCount = repoTools(reader(), { ...limits, maxLookups: 1 }, 8);
    await byCount.run("list_files", { path: "" });
    expect(await byCount.run("list_files", { path: "" })).toContain("budget for this review is used up");
    expect(byCount.stats().exhausted).toBe(true);

    const byFiles = repoTools(reader(), { ...limits, maxFilesRead: 1 }, 8);
    expect(await byFiles.run("search_code", { query: "charge", path: "src" })).toContain("The file budget ran out part-way through.");
    expect(await byFiles.run("list_files", { path: "" })).toContain("used up");

    const byTime = repoTools(reader(), { ...limits, deadline: 1000 }, 8, () => 2000);
    expect(await byTime.run("list_files", { path: "" })).toContain("used up");
  });

  it("hides anything that looks like a secret in what it returns, and survives a failing lookup", async () => {
    const leaky: RepoReader = {
      listFiles: async () => ({ files: [{ path: "src/config.ts", size: 60 }], truncated: false }),
      readFile: async () => 'const key = "sk-proj-abcdefghijklmnopqrstuvwxyz123456";',
    };
    const out = await repoTools(leaky, limits, 8).run("search_code", { query: "key", path: "src" });
    expect(out).not.toContain("sk-proj-abcdefghijklmnopqrstuvwxyz123456");

    const broken: RepoReader = { listFiles: async () => { throw new Error("https://api.bitbucket.org/secret-url"); }, readFile: async () => null };
    expect(await repoTools(broken, limits, 8).run("list_files", { path: "" })).toBe("That lookup failed. Try a different path, or carry on without it.");
  });
});

describe("cost with cached input", () => {
  it("counts cache reads at a tenth and cache writes at a quarter more", () => {
    expect(usageCostUsd("claude-sonnet-5-5", { inputTokens: 1_000_000, outputTokens: 0 }, {})).toBe(2);
    expect(usageCostUsd("claude-sonnet-5-5", { inputTokens: 1_000_000, outputTokens: 0, cacheReadTokens: 1_000_000 }, {})).toBeCloseTo(0.2, 6);
    expect(usageCostUsd("claude-sonnet-5-5", { inputTokens: 1_000_000, outputTokens: 100_000, cacheWriteTokens: 1_000_000 }, {})).toBeCloseTo(3.5, 6);
    expect(usageCostUsd("unknown-model", { inputTokens: 1, outputTokens: 1 }, {})).toBeNull();
  });
});
