import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { runAgents } from "../src/lib/engine/orchestrate";
import { overrideProvider, pickProviders, type ProviderId } from "../src/lib/engine/providers";
import { fixtureHost, fixtureRef } from "./fixture-host";
import { FIXTURES } from "./fixtures";
import { fakeModel } from "./fake-model";
import { scoreCase, totalsOf, type CaseScore } from "./score";

/**
 * pnpm eval              compares REVIEW_MODE=classic (v2's single reviewer)
 *                        with the specialist team, on every fixture, with the
 *                        models and keys in your environment. THIS CALLS THE
 *                        MODELS AND COSTS MONEY: about $0.05 to $0.40 per
 *                        fixture per mode with the default models.
 * EVAL_FAKE=1 pnpm eval  the same run against a scripted fake model: free,
 *                        checks the harness, says nothing about quality.
 *
 * EVAL_MODES=classic,agents  EVAL_PROVIDERS=claude,gpt  EVAL_DEEP=1  EVAL_ONLY=idor-invoice,sqli-search
 * Results go to eval/results/<time>.json.
 */
const fake = process.env.EVAL_FAKE === "1";
const modes = (process.env.EVAL_MODES ?? "classic,agents").split(",").map((m) => m.trim()).filter(Boolean);
const only = process.env.EVAL_ONLY?.split(",").map((s) => s.trim());
const fixtures = FIXTURES.filter((f) => !only || only.includes(f.id));
const providerIds = process.env.EVAL_PROVIDERS?.split(",").map((s) => s.trim()) as ProviderId[] | undefined;

interface ModeResult {
  mode: string;
  cases: CaseScore[];
  costUsd: number | null;
  seconds: number;
  failures: { id: string; error: string }[];
}

describe("eval", () => {
  it(
    "scores each review mode on the fixtures",
    async () => {
      const env: Record<string, string | undefined> = { ...process.env, MAX_COST_PER_REVIEW_USD: process.env.MAX_COST_PER_REVIEW_USD ?? "5", DEPENDENCY_CHECK: "off" };
      if (fake) {
        env.ANTHROPIC_API_KEY = "fake";
        overrideProvider("claude", (e, o) => fakeModel(o?.model ?? "fake-model", o?.effort));
      }
      const providers = pickProviders(fake ? ["claude"] : providerIds, env);
      if (!providers) throw new Error("No model has a key. Set one, or run with EVAL_FAKE=1.");

      const results: ModeResult[] = [];
      for (const mode of modes) {
        const r: ModeResult = { mode, cases: [], costUsd: 0, seconds: 0, failures: [] };
        for (const fx of fixtures) {
          try {
            const result = await runAgents({
              host: fixtureHost(fx),
              ref: fixtureRef(fx),
              providers,
              requestedBy: "eval",
              deep: process.env.EVAL_DEEP === "1",
              env: { ...env, REVIEW_MODE: mode === "classic" ? "classic" : "agents" },
            });
            const reported = result.findings.filter((x) => x.placement === "inline" || x.placement === "summary").map((x) => x.finding);
            r.cases.push(scoreCase(fx, reported));
            r.costUsd = r.costUsd === null || result.costUsd === null ? null : r.costUsd + result.costUsd;
            r.seconds += result.seconds;
          } catch (err) {
            r.failures.push({ id: fx.id, error: err instanceof Error ? err.message : String(err) });
          }
        }
        results.push(r);
      }
      if (fake) overrideProvider("claude", null);

      const pct = (x: number | null) => (x === null ? "—" : `${Math.round(x * 100)}%`);
      const lines = results.map((r) => {
        const t = totalsOf(r.cases);
        return `${r.mode.padEnd(8)} precision ${pct(t.precision).padStart(4)}  recall ${pct(t.recall).padStart(4)}  F1 ${pct(t.f1).padStart(4)}  (tp ${t.tp}, fp ${t.fp}, fn ${t.fn})  cost ${r.costUsd === null ? "unknown" : `$${r.costUsd.toFixed(2)}`}  ${r.seconds.toFixed(0)}s  failures ${r.failures.length}`;
      });
      console.info(`\nEval on ${fixtures.length} fixtures${fake ? " (FAKE model: checks the harness only)" : ""}\n${lines.join("\n")}\n`);

      const dir = path.join(__dirname, "results");
      mkdirSync(dir, { recursive: true });
      const file = path.join(dir, `${new Date().toISOString().replace(/[:.]/g, "-")}${fake ? "-fake" : ""}.json`);
      writeFileSync(file, JSON.stringify({ fake, fixtures: fixtures.map((f) => f.id), results: results.map((r) => ({ ...r, totals: totalsOf(r.cases) })) }, null, 2));
      console.info(`Written to ${file}`);

      expect(results.length).toBe(modes.length);
    },
    60 * 60 * 1000,
  );
});
