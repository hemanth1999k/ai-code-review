import { describe, expect, it, vi } from "vitest";

import { extraToolNames, repoTools, type RepoReader } from "@/lib/engine/repo-tools";

const limits = { maxLookups: 20, maxFilesRead: 50, deadline: Date.now() + 60_000, searchFileCap: 100 };
const files: Record<string, string> = { "src/auth.ts": "export const check = () => true;\n", ".env": "SECRET=1\n" };
const base: RepoReader = {
  listFiles: async () => ({ files: Object.keys(files).map((path) => ({ path })), truncated: false }),
  readFile: async (p) => files[p] ?? null,
};
const history = {
  log: vi.fn(async (path: string) => [
    { oid: "a".repeat(40), date: "2026-11-02", message: `fix: validate order ids in ${path || "repo"}\n\nlonger body` },
    { oid: "b".repeat(40), date: "2026-10-01", message: "initial" },
  ]),
  readAt: vi.fn(async (oid: string, path: string) => (oid.startsWith("a") && path === "src/auth.ts" ? "export const check = (id) => isValid(id);\n" : null)),
};

describe("history lookups", () => {
  it("are offered only when the copy carries history", () => {
    expect(extraToolNames(base)).toEqual([]);
    expect(extraToolNames({ ...base, history })).toEqual(["git_log", "read_file_at"]);
    expect(repoTools(base, limits, 5).specs.map((s) => s.name)).not.toContain("git_log");
    expect(repoTools({ ...base, history }, limits, 5).specs.map((s) => s.name)).toContain("read_file_at");
  });

  it("lists recent commits for a path, first line only", async () => {
    const t = repoTools({ ...base, history }, limits, 5);
    const out = await t.run("git_log", { path: "src/auth.ts" });
    expect(out).toContain("aaaaaaaaaa 2026-11-02 fix: validate order ids in src/auth.ts");
    expect(out).not.toContain("longer body");
  });

  it("reads a file at an earlier commit by short id, and keeps secret files closed", async () => {
    const t = repoTools({ ...base, history }, limits, 5);
    expect(await t.run("read_file_at", { commit: "aaaaaaa", path: "src/auth.ts", start_line: null, end_line: null })).toContain("1  export const check = (id) => isValid(id);");
    expect(await t.run("read_file_at", { commit: "not-a-sha", path: "src/auth.ts", start_line: null, end_line: null })).toContain("commit id");
    expect(await t.run("read_file_at", { commit: "aaaaaaa", path: ".env", start_line: null, end_line: null })).toContain("not available");
    expect(await t.run("read_file_at", { commit: "aaaaaaa", path: "../etc/passwd", start_line: null, end_line: null })).toContain("not usable");
  });

  it("refuses history tools on a reader without history", async () => {
    const t = repoTools(base, limits, 5);
    expect(await t.run("git_log", { path: "" })).toContain("no tool");
  });
});

describe("dependency lookups", () => {
  it("are offered only with a checker, validate input, and count against the budget", async () => {
    const check = vi.fn(async (eco: string, name: string, version: string) => `1 known vulnerability for ${name}@${version} (${eco})`);
    const t = repoTools(base, { ...limits, maxLookups: 2 }, 5, Date.now, { dependencies: check });
    expect(t.specs.map((s) => s.name)).toContain("check_dependency");
    expect(await t.run("check_dependency", { ecosystem: "NPM", name: "lodash", version: "^4.17.20" })).toBe("1 known vulnerability for lodash@4.17.20 (npm)");
    expect(await t.run("check_dependency", { ecosystem: "cobol", name: "x", version: "1" })).toContain("ecosystem must be one of");
    expect(await t.run("check_dependency", { ecosystem: "npm", name: "x", version: "1" })).toContain("budget");
    expect(check).toHaveBeenCalledTimes(1);
  });

  it("is not available without a checker", async () => {
    const t = repoTools(base, limits, 5);
    expect(t.specs.map((s) => s.name)).not.toContain("check_dependency");
    expect(await t.run("check_dependency", { ecosystem: "npm", name: "x", version: "1" })).toContain("no tool");
  });

  it("never lets a failing lookup break the review", async () => {
    const t = repoTools(base, limits, 5, Date.now, { dependencies: async () => Promise.reject(new Error("net down")) });
    expect(await t.run("check_dependency", { ecosystem: "PyPI", name: "requests", version: "2.0.0" })).toContain("failed");
  });
});
