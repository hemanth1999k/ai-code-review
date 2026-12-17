import { afterEach, describe, expect, it } from "vitest";

import type { Found } from "@/lib/engine/contract";
import { mergeDuplicates, runAgents } from "@/lib/engine/orchestrate";
import { fingerprintKey } from "@/lib/engine/findings";
import { overrideProvider, pickProviders } from "@/lib/engine/providers";
import type { CompletionRequest, Provider } from "@/lib/engine/providers/types";

import { fakeModel } from "../eval/fake-model";
import { fixtureHost, fixtureRef } from "../eval/fixture-host";
import { FIXTURES } from "../eval/fixtures";

const f = (over: Partial<Found> = {}): Found => ({
  severity: "high", category: "security", file: "src/a.ts", line: 4, side: "new", title: "Security wording", evidence: "x", problem: "p", impact: "i", fix: "f",
  foundBy: ["Security agent"], verdict: "confirmed", ...over,
});
const id = (x: Found) => `${fingerprintKey(x)}|${x.line ?? ""}`;
const same = (...pairs: [Found, Found][]) => new Map(pairs.map(([a, b]) => [id(a), id(b)]));

const sec = f();
const cor = f({ category: "correctness", title: "Correctness wording", severity: "medium", foundBy: ["Correctness agent"] });
const rel = f({ category: "reliability", title: "Reliability wording", severity: "critical", line: 6, foundBy: ["Reliability agent"] });

describe("mergeDuplicates", () => {
  it("folds repeats into the kept finding, with everyone credited and the worst severity", () => {
    const r = mergeDuplicates([cor, sec, rel], same([cor, sec], [rel, sec]));
    expect(r.merged).toBe(2);
    expect(r.kept).toHaveLength(1);
    expect(r.kept[0]).toMatchObject({ title: "Security wording", severity: "critical" });
    expect(r.kept[0].foundBy.sort()).toEqual(["Correctness agent", "Reliability agent", "Security agent"]);
  });

  it("leaves separate findings on one line alone", () => {
    expect(mergeDuplicates([sec, cor], new Map())).toEqual({ kept: [sec, cor], merged: 0, dismissed: 0 });
  });

  it("keeps a repeat whose original was refuted", () => {
    const r = mergeDuplicates([cor], same([cor, sec]));
    expect(r.kept).toEqual([cor]);
    expect(r.merged).toBe(0);
  });

  it("follows chains, and survives findings that point at each other", () => {
    expect(mergeDuplicates([sec, cor, rel], same([rel, cor], [cor, sec])).kept.map((x) => x.title)).toEqual(["Security wording"]);
    expect(mergeDuplicates([sec, cor, rel], same([sec, cor], [cor, sec], [rel, sec])).kept).toHaveLength(1);
  });

  it("drops the whole group when its worst finding was dismissed", () => {
    expect(mergeDuplicates([sec, cor], same([cor, sec]), (x) => x.category === "security")).toEqual({ kept: [], merged: 1, dismissed: 1 });
  });

  it("never lets a dismissed small finding hide a worse one, whichever was kept", () => {
    const small = (x: Found) => x.category === "correctness";
    for (const pairs of [same([cor, sec]), same([sec, cor])]) {
      const r = mergeDuplicates([sec, cor], pairs, small);
      expect(r.dismissed).toBe(0);
      expect(r.kept[0]).toMatchObject({ title: "Security wording", severity: "high" });
    }
  });
});

describe("repeats across specialists, end to end", () => {
  afterEach(() => overrideProvider("claude", null));

  /** The correctness agent reports the invoice bug too; the verifier answers as told. */
  const review = (duplicateOf: (id: number, count: number) => unknown, more: Partial<Parameters<typeof runAgents>[0]> = {}) => {
    const change = async (req: CompletionRequest, base: Provider) => {
      const out = await base.complete(req);
      const body = JSON.parse(out.text);
      if (req.system.includes("You are the correctness specialist")) {
        body.findings.push({
          severity: "medium", category: "correctness", file: "src/routes/invoices.ts", line: 13, side: "new", title: "Lookup not scoped to the user",
          evidence: "const invoice = await db.invoice.findUnique({ where: { id: req.params.id } });", problem: "Wrong rows.", impact: "i", fix: "f", cwe: null, confidence: 0.8, exploitScenario: null,
        });
      }
      if (req.system.startsWith("You are the verifier")) for (const v of body.verdicts) v.duplicateOf = duplicateOf(v.id, body.verdicts.length);
      return { ...out, text: JSON.stringify(body) };
    };
    const wrap = (p: Provider): Provider => ({ ...p, with: (o) => wrap(p.with(o)), complete: (req) => change(req, p) });
    overrideProvider("claude", (_e, o) => wrap(fakeModel(o?.model ?? "fake-model", o?.effort)));
    const env = { ANTHROPIC_API_KEY: "fake", DEPENDENCY_CHECK: "off" };
    const fx = FIXTURES.find((x) => x.id === "idor-invoice")!;
    return runAgents({ host: fixtureHost(fx), ref: fixtureRef(fx), providers: pickProviders(["claude"], env)!, requestedBy: "test", env, ...more });
  };

  it("posts one comment credited to both agents, and says so in the summary", async () => {
    const r = await review((n) => (n === 2 ? 1 : null));
    expect(r.inline).toHaveLength(1);
    expect(r.inline[0].body).toContain("CWE-639");
    expect(r.inline[0].body).toMatch(/found by .*Security agent.*Correctness agent/i);
    expect(r.verifier?.merged).toBe(1);
    expect(r.summary).toContain("1 repeat merged");
  });

  it("posts both when the verifier says they are different, or answers with nonsense", async () => {
    for (const answer of [null, 99, 0, "two", undefined]) expect((await review((n) => (n === 2 ? answer : null))).inline).toHaveLength(2);
    expect((await review((n) => n)).inline).toHaveLength(2);
  });

  it("does not raise a merged finding the team dismissed", async () => {
    const dismissed = [{ file: "src/routes/invoices.ts", line: null, category: "security", title: "Invoice fetched by id without an ownership check" }];
    const r = await review((n) => (n === 2 ? 1 : null), { memory: { notes: [], dismissed } });
    expect(r.inline).toHaveLength(0);
  });
});
