import { beforeEach, describe, expect, it, vi } from "vitest";

import type { CodeHost, HostComment } from "@/lib/hosts/types";

const engine = vi.hoisted(() => ({ runReview: vi.fn() }));
vi.mock("@/lib/engine/run", () => ({
  runReview: engine.runReview,
  ReviewError: class ReviewError extends Error {
    status = 422;
  },
}));

import { ReviewError } from "@/lib/engine/run";
import { isBotComment, reviewAndPublish, sortComments, tagged, tagOf } from "@/lib/publish";

const c = (id: string, body: string, parentId: string | null = null): HostComment => ({ id, body, parentId, path: "", line: null });
const vis = (body: string, kind: string) => tagged(body, kind, false);
const hid = (body: string, kind: string) => tagged(body, kind, true);

describe("the bot's own comments", () => {
  it("are recognised by either tag style, on the last line only", () => {
    expect(tagOf(vis("text", "summary"))).toBe("summary");
    expect(tagOf(hid("text", "finding"))).toBe("finding");
    expect(tagOf(hid("text", "running:a1b2c3d4e5f6"))).toBe("running:a1b2c3d4e5f6");
    expect(isBotComment("I saw `ai-code-review:summary` above, is that right?")).toBe(false);
    expect(isBotComment("/ai-review")).toBe(false);
  });

  it("are sorted into summary, findings and findings with replies", () => {
    const sorted = sortComments([
      c("1", hid("sum", "summary")),
      c("2", hid("f1", "finding")),
      c("3", hid("f2", "finding")),
      c("4", "I disagree", "3"),
      c("5", "a human comment"),
    ]);
    expect(sorted.summary?.id).toBe("1");
    expect(sorted.findings.map((x) => x.id)).toEqual(["2", "3"]);
    expect([...sorted.replied]).toEqual(["3"]);
  });
});

describe("review and publish, on either host", () => {
  const ref = { host: "github" as const, owner: "acme", repo: "api", number: 7 };
  const providers = [{ id: "claude" as const, label: "Claude", model: "m", complete: vi.fn(), with: vi.fn() }];
  const pr = (head: string) => ({ title: "T", description: "", state: "open", author: "sam", url: "u", head, sourceBranch: "s", destinationBranch: "d" });
  const result = {
    pullRequest: { title: "T", url: "u", author: "sam", head: "a".repeat(40), sourceBranch: "s", destinationBranch: "d", state: "open" },
    summary: "**AI Code Review — Worth a look**",
    inline: [{ file: "src/pay.ts", line: 12, side: "new" as const, severity: "high" as const, body: "**HIGH**" }],
    model: "m", provider: "Claude", costUsd: 0.1, inputTokens: 1, outputTokens: 1, seconds: 1,
  };

  const mocks = {
    getPullRequest: vi.fn(), listComments: vi.fn(), createSummary: vi.fn(), updateSummary: vi.fn(), createInline: vi.fn(), deleteInline: vi.fn(),
  };
  const host = (hidden: boolean) => ({ id: "github", label: "GitHub", hidesHtmlComments: hidden, ...mocks }) as unknown as CodeHost;
  const run = (over: { hidden?: boolean; now?: number } = {}) =>
    reviewAndPublish({ host: host(over.hidden ?? true), ref, providers, requestedBy: "sam", command: "/ai-review", now: over.now });

  beforeEach(() => {
    for (const f of [...Object.values(mocks), engine.runReview]) f.mockReset();
    mocks.getPullRequest.mockResolvedValue(pr("a".repeat(40)));
    mocks.listComments.mockResolvedValue([]);
    mocks.createSummary.mockResolvedValue("i:100");
    mocks.createInline.mockResolvedValue("r:200");
    engine.runReview.mockResolvedValue(result);
  });

  it("tells the review what people already answered, and whether to look deeper", async () => {
    const finding = hid("**🟠 High · Security**\n\n**Order id is not checked**\n\n**Problem:** p", "finding");
    mocks.listComments.mockResolvedValue([
      { ...c("r:2", finding), path: "src/pay.ts", line: 12 },
      c("r:3", "Intentional,   the gateway checks it.", "r:2"),
      c("r:4", "ok thanks", "r:3"),
      { ...c("r:5", finding), path: "src/other.ts", line: 4 },
    ]);
    await reviewAndPublish({ host: host(true), ref, providers, requestedBy: "sam", command: "/ai-review", deep: true });
    const opts = engine.runReview.mock.calls[0][0];
    expect(opts.deep).toBe(true);
    expect(opts.command).toBe("/ai-review");
    expect(opts.answered).toEqual([
      { file: "src/pay.ts", line: 12, category: "security", title: "Order id is not checked", finding: "**🟠 High · Security** **Order id is not checked** **Problem:** p", replies: ["Intentional, the gateway checks it.", "ok thanks"] },
    ]);
    // The answered one stays; the one nobody replied to is replaced.
    expect(mocks.deleteInline.mock.calls.map((x) => x[1])).toEqual(["r:5"]);
    expect(mocks.createSummary.mock.calls[0][1]).toContain("checking the rest of the repository");
  });

  it("posts a progress note, the inline findings pinned to the reviewed commit, then the summary", async () => {
    expect((await run()).status).toBe("posted");
    expect(mocks.createSummary.mock.calls[0][1]).toMatch(/<!-- ai-code-review:running:a{12} -->$/);
    expect(mocks.createInline).toHaveBeenCalledWith(ref, "**HIGH**\n\n<!-- ai-code-review:finding -->", { path: "src/pay.ts", line: 12, side: "new" }, "a".repeat(40));
    expect(mocks.updateSummary).toHaveBeenLastCalledWith(ref, "i:100", "**AI Code Review — Worth a look**\n\n<!-- ai-code-review:summary -->");
  });

  it("uses a visible tag on a host that shows HTML comments as text", async () => {
    await run({ hidden: false });
    expect(mocks.createInline.mock.calls[0][1]).toBe("**HIGH**\n\n`ai-code-review:finding`");
  });

  it("on a re-run updates the summary in place and replaces old findings, keeping any with replies", async () => {
    mocks.listComments.mockResolvedValue([
      c("i:1", hid("old sum", "summary")),
      c("r:2", hid("old f1", "finding")),
      c("r:3", hid("old f2", "finding")),
      c("r:4", "a reply", "r:3"),
      c("i:5", "a human comment"),
    ]);
    expect((await run()).status).toBe("posted");
    expect(mocks.deleteInline.mock.calls.map((x) => x[1])).toEqual(["r:2"]);
    expect(mocks.updateSummary.mock.calls.every((x) => x[1] === "i:1")).toBe(true);
    expect(mocks.createSummary).not.toHaveBeenCalled();
  });

  it("does not start a second review while one is running, but takes over a stuck one", async () => {
    const now = 1_700_000_000_000;
    mocks.listComments.mockResolvedValue([c("i:1", hid(`reading\n\n_started ${now - 60_000}_`, "running:aaaaaaaaaaaa"))]);
    expect((await run({ now })).status).toBe("busy");
    expect(engine.runReview).not.toHaveBeenCalled();

    mocks.listComments.mockResolvedValue([c("i:1", hid(`reading\n\n_started ${now - 11 * 60_000}_`, "running:aaaaaaaaaaaa"))]);
    expect((await run({ now })).status).toBe("posted");
  });

  it("posts nothing inline when new commits arrived during the review", async () => {
    mocks.getPullRequest.mockResolvedValueOnce(pr("a".repeat(40))).mockResolvedValueOnce(pr("b".repeat(40)));
    expect((await run()).status).toBe("stale");
    expect(mocks.createInline).not.toHaveBeenCalled();
    expect(mocks.updateSummary.mock.calls.at(-1)?.[2]).toContain("new commits");
  });

  it("says so on the pull request when the review fails, naming the command to retry", async () => {
    engine.runReview.mockRejectedValue(new ReviewError("This pull request has no changes to review."));
    expect(await run()).toEqual({ status: "failed", message: "This pull request has no changes to review." });
    expect(mocks.updateSummary.mock.calls.at(-1)?.[2]).toContain("Comment `/ai-review` to try again.");
  });

  it("still posts the summary when the host refuses an inline comment", async () => {
    mocks.createInline.mockRejectedValue(new Error("nope"));
    expect((await run()).status).toBe("posted");
    expect(mocks.updateSummary.mock.calls.at(-1)?.[2]).toContain("GitHub refused 1 inline comment: `src/pay.ts:12`.");
  });
});
