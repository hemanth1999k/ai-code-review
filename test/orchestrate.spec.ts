import { afterEach, describe, expect, it } from "vitest";

import { prepareReview, runAgentTask, runAgents } from "@/lib/engine/orchestrate";
import { overrideProvider, pickProviders } from "@/lib/engine/providers";
import type { CompletionRequest, Provider } from "@/lib/engine/providers/types";
import { ReviewError } from "@/lib/engine/run";

import { fakeModel } from "../eval/fake-model";
import { fixtureHost, fixtureRef, type Fixture } from "../eval/fixture-host";
import { FIXTURES } from "../eval/fixtures";

const fx = (id: string) => FIXTURES.find((f) => f.id === id)!;
const env = { ANTHROPIC_API_KEY: "fake", DEPENDENCY_CHECK: "off" };

/** The fake model, also recording every request it is sent. */
function recording() {
  const seen: CompletionRequest[] = [];
  const wrap = (p: Provider): Provider => ({ ...p, with: (o) => wrap(p.with(o)), complete: (req) => (seen.push(req), p.complete(req)) });
  overrideProvider("claude", (_e, o) => wrap(fakeModel(o?.model ?? "fake-model", o?.effort)));
  return seen;
}

const run = (f: Fixture, extra: Record<string, string> = {}, more: Partial<Parameters<typeof runAgents>[0]> = {}) => {
  const e = { ...env, ...extra };
  return runAgents({ host: fixtureHost(f), ref: fixtureRef(f), providers: pickProviders(["claude"], e)!, requestedBy: "test", env: e, ...more });
};

/** The fake model with its answers changed by a function, kept through every .with(). */
function scripted(change: (req: CompletionRequest, base: Provider) => ReturnType<Provider["complete"]>) {
  const wrap = (p: Provider): Provider => ({ ...p, with: (o) => wrap(p.with(o)), complete: (req) => change(req, p) });
  overrideProvider("claude", (_e, o) => wrap(fakeModel(o?.model ?? "fake-model", o?.effort)));
}

afterEach(() => overrideProvider("claude", null));

describe("the review team, end to end on a fixture", () => {
  it("runs each specialist, verifies, and posts a confirmed security finding with its CWE", async () => {
    const seen = recording();
    const r = await run(fx("idor-invoice"));
    const roles = seen.map((q) => q.system.split("\n").find((l) => l.startsWith("You ")) ?? "");
    expect(roles.filter((x) => /^You are the [\w ]+ specialist/.test(x))).toHaveLength(4);
    expect(roles.some((x) => x?.startsWith("You are the verifier"))).toBe(true);
    expect(r.inline).toHaveLength(1);
    expect(r.inline[0].body).toContain("CWE-639");
    expect(r.inline[0].body).toMatch(/found by Security agent/i);
    expect(r.inline[0].body).toMatch(/confirmed by claude-opus-5-5/i);
    expect(r.summary).toContain("**Review team**");
    expect(r.verifier).toMatchObject({ confirmed: 1, refuted: 0 });
  });

  it("drops what the verifier refutes, so a clean change gets no comments", async () => {
    recording();
    const r = await run(fx("clean-refactor"));
    expect(r.inline).toHaveLength(0);
    expect(r.verifier?.refuted).toBe(1);
    expect(r.findings.find((x) => x.placement === "refuted")?.finding.verdictReason).toContain("UTC");
  });

  it("in classic mode runs one generalist with no verifier, and the false alarm is posted", async () => {
    const seen = recording();
    const r = await run(fx("clean-refactor"), { REVIEW_MODE: "classic" });
    expect(seen).toHaveLength(1);
    expect(r.verifier).toBeUndefined();
    expect(r.inline).toHaveLength(1);
    expect(r.summary).not.toContain("Review team");
  });

  it("keeps each specialist to its own categories", async () => {
    // A correctness agent that also reports a security issue: the security one is dropped.
    scripted(async (req, base) => {
      const out = await base.complete(req);
      if (!req.system.includes("You are the correctness specialist")) return out;
      const body = JSON.parse(out.text);
      body.findings.push({ ...body.findings[0], category: "security", title: "Off-topic" });
      return { ...out, text: JSON.stringify(body) };
    });
    const e = { ...env, AGENTS: "correctness", VERIFY: "off" };
    const p = await prepareReview({ host: fixtureHost(fx("off-by-one-pagination")), ref: fixtureRef(fx("off-by-one-pagination")), providers: pickProviders(["claude"], e)!, requestedBy: "t", env: e });
    const a = await runAgentTask(p, p.tasks[0], { host: fixtureHost(fx("off-by-one-pagination")), env: e });
    expect(a.ok).toBe(true);
    expect(a.offTopic).toBe(1);
    expect(a.review?.findings.map((f) => f.category)).toEqual(["correctness"]);
  });

  it("gives the reviewers the team's memory and never raises a dismissed finding again", async () => {
    const seen = recording();
    const r = await run(fx("idor-invoice"), {}, {
      memory: async (files) => ({
        notes: [`Files in this pull request: ${files.join(", ")}`, "Invoices are public by design."],
        dismissed: [{ file: "src/routes/invoices.ts", line: null, category: "security", title: "Invoice fetched by id without an ownership check" }],
      }),
    });
    expect(seen.find((q) => q.system.includes("security specialist"))?.user).toContain("Invoices are public by design.");
    expect(seen[0].user).toContain("TEAM MEMORY");
    expect(r.inline).toHaveLength(0);
    expect(r.summary).toContain("dismissed");
  });

  it("says which agent did not finish, and fails only when none did", async () => {
    scripted((req, base) => (req.system.includes("You are the reliability and performance specialist") ? Promise.reject(new Error("boom")) : base.complete(req)));
    const r = await run(fx("sqli-search"));
    expect(r.agents.find((a) => a.label === "Reliability agent")?.error).toBeTruthy();
    expect(r.summary).toContain("Reliability agent did not complete");
    expect(r.inline.length).toBeGreaterThan(0);

    scripted(() => Promise.reject(new Error("down")));
    await expect(run(fx("sqli-search"), { TRIAGE: "off" })).rejects.toThrow();
  });

  it("refuses before spending when the estimate is over the cap", async () => {
    recording();
    await expect(run(fx("sqli-search"), { PRICE_FAKE_MODEL: "1000/1000", MAX_COST_PER_REVIEW_USD: "0.5" })).rejects.toBeInstanceOf(ReviewError);
  });

  it("lets triage narrow who reads what, but never skips security on code", async () => {
    const seen = recording();
    const many: Fixture = {
      id: "many",
      title: "Many files",
      files: Object.fromEntries(["a", "b", "c", "d"].map((n) => [`src/${n}.ts`, { after: `export const ${n} = 1;\n` }])),
      expected: [],
    };
    scripted(async (req, base) => {
      seen.push(req);
      if (!req.system.startsWith("You plan a code review")) return base.complete(req);
      return { text: JSON.stringify({ agents: [{ agent: "security", run: false, files: [], focus: "" }, { agent: "bloat", run: false, files: [], focus: "" }, { agent: "reliability", run: true, files: ["src/a.ts"], focus: "Look at a." }], summary: "s" }), model: "m", inputTokens: 1, outputTokens: 1 };
    });
    const e = { ...env };
    const p = await prepareReview({ host: fixtureHost(many), ref: fixtureRef(many), providers: pickProviders(["claude"], e)!, requestedBy: "t", env: e });
    expect(p.tasks.map((t) => t.specialist).sort()).toEqual(["correctness", "reliability", "security"]);
    expect(p.tasks.find((t) => t.specialist === "reliability")?.files).toEqual(["src/a.ts"]);
    expect(p.triage?.summary).toBe("s");
  });
});
