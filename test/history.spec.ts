import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { afterAll, beforeEach, describe, expect, it } from "vitest";

import { schema, useDbForTests, type Db } from "@/lib/db";
import { finishRecord, getReviewRecord, isDismissal, listMemory, loadMemory, recordDismissals, startRecord } from "@/lib/db/history";
import type { Found } from "@/lib/engine/contract";
import type { ReviewResult } from "@/lib/engine/orchestrate";

/** The history store against an in-memory Postgres (PGlite): the same SQL as production. */
let pg: PGlite;

beforeEach(async () => {
  pg = new PGlite();
  await useDbForTests(drizzle(pg, { schema }) as unknown as Db);
});

afterAll(async () => {
  await useDbForTests(null);
});

const ref = (number: number) => ({ host: "github" as const, owner: "acme", repo: "api", number });
const answered = (title: string, reply: string, file = "src/pay.ts") => ({ file, line: 12, finding: "f", replies: [reply], category: "security", title });

const found = (over: Partial<Found> = {}): Found => ({
  severity: "high", category: "security", file: "src/pay.ts", line: 12, side: "new", title: "Order id is not checked",
  evidence: "token=sk_live_abcdefghijklmnopqrstuvwx", problem: "p", impact: "i", fix: "x", foundBy: ["Security agent"], verdict: "confirmed", ...over,
});

const result = (findings: ReviewResult["findings"]): ReviewResult => ({
  pullRequest: { title: "T", url: "u", author: "a", head: "h", sourceBranch: "s", destinationBranch: "d", state: "open" },
  summary: "S", inline: [], model: "m", provider: "p", costUsd: 0.1, inputTokens: 1, outputTokens: 1, seconds: 1, agents: [], findings, memoryUsed: 0,
});

describe("what counts as a dismissal", () => {
  it("knows a turned-down finding from an accepted one", () => {
    for (const yes of ["Intentional, the gateway checks it.", "won't fix", "False positive: validated upstream", "This is handled in middleware.ts", "by design"]) expect(isDismissal(yes)).toBe(true);
    for (const no of ["Good catch, fixed.", "Fixed in the next commit", "ok", "will fix, thanks", "Can you explain?"]) expect(isDismissal(no)).toBe(false);
  });
});

describe("history store", () => {
  it("remembers a dismissal and gives it to later reviews of the same file only", async () => {
    expect(await recordDismissals(ref(1), [answered("Order id is not checked", "Intentional: the gateway checks it."), answered("Other", "thanks, fixed")])).toBe(1);
    const mem = await loadMemory(ref(2), ["src/pay.ts", "src/x.ts"]);
    expect(mem.dismissed).toEqual([{ file: "src/pay.ts", line: null, category: "security", title: "Order id is not checked" }]);
    expect(mem.notes[0]).toContain("The team said: Intentional: the gateway checks it.");
    expect((await loadMemory(ref(2), ["src/other.ts"])).dismissed).toEqual([]);
    expect((await loadMemory({ host: "github", owner: "acme", repo: "web" }, ["src/pay.ts"])).dismissed).toEqual([]);
  });

  it("proposes a rule, switched off, once the same finding is dismissed on three pull requests", async () => {
    for (const [n, file] of [[1, "a.ts"], [2, "b.ts"]] as const) await recordDismissals(ref(n), [answered("Missing CSRF token", "by design: API only", file)]);
    expect(await listMemory()).toHaveLength(0);
    await recordDismissals(ref(3), [answered("Missing CSRF token", "by design, bearer tokens", "c.ts")]);
    const rules = await listMemory();
    expect(rules).toHaveLength(1);
    expect(rules[0]).toMatchObject({ kind: "rule", source: "auto", enabled: false });
    expect(rules[0].text).toContain("dismissed on 3 pull requests");
    // Not proposed twice.
    await recordDismissals(ref(4), [answered("Missing CSRF token", "intentional", "d.ts")]);
    expect(await listMemory()).toHaveLength(1);
    // Switched-off rules are not given to reviewers.
    expect((await loadMemory(ref(5), ["a.ts"])).notes.some((n) => n.startsWith("Rule:"))).toBe(false);
  });

  it("records a review and its findings, redacted, and marks the ones not raised again as fixed", async () => {
    const first = await startRecord(ref(9), { requestedBy: "sam", deep: false, status: "running" });
    await finishRecord(first, ref(9), result([{ finding: found(), placement: "inline" }, { finding: found({ title: "Refuted one", verdict: "refuted" }), placement: "refuted" }]), "posted");
    const rec = await getReviewRecord(first!);
    expect(rec?.review.status).toBe("posted");
    expect(rec?.findings.map((f) => [f.title, f.status])).toEqual([["Order id is not checked", "open"], ["Refuted one", "refuted"]]);
    expect(rec?.findings[0].evidence).not.toContain("sk_live_abcdefghijklmnopqrstuvwx");

    const second = await startRecord(ref(9), { requestedBy: "sam", deep: false, status: "running" });
    await finishRecord(second, ref(9), result([]), "posted");
    const again = await getReviewRecord(first!);
    expect(again?.findings[0].status).toBe("fixed");
  });

  it("does nothing, quietly, without a database", async () => {
    await useDbForTests(null);
    expect(await startRecord(ref(1), { requestedBy: "x", deep: false, status: "running" })).toBeNull();
    expect(await loadMemory(ref(1), ["a"])).toEqual({ notes: [], dismissed: [] });
    expect(await recordDismissals(ref(1), [answered("t", "intentional")])).toBe(0);
  });
});
