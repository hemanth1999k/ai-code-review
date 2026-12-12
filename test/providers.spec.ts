import { describe, expect, it } from "vitest";

import type { Finding } from "@/lib/engine/contract";
import { costUsd, estimateTokens, limits, priceFor } from "@/lib/engine/cost";
import { availableProviders, pickProviders } from "@/lib/engine/providers";
import { renderInline } from "@/lib/engine/render";
import { mergePlaced } from "@/lib/engine/run";
import { REVIEW_SCHEMA } from "@/lib/engine/schema";

const both = { ANTHROPIC_API_KEY: "k", OPENAI_API_KEY: "k" };

describe("providers", () => {
  it("offers only the ones that have a key, Claude first", () => {
    expect(availableProviders({})).toEqual([]);
    expect(availableProviders({ OPENAI_API_KEY: "k" }).map((p) => p.id)).toEqual(["gpt"]);
    expect(availableProviders(both).map((p) => p.id)).toEqual(["claude", "gpt"]);
  });

  it("uses the default models unless told otherwise", () => {
    const [claude, gpt] = availableProviders(both);
    expect(claude.model).toBe("claude-sonnet-5-5");
    expect(gpt.model).toBe("gpt-5.5");
    expect(availableProviders({ ANTHROPIC_API_KEY: "k", ANTHROPIC_MODEL: "claude-sonnet-5-5" })[0].model).toBe("claude-sonnet-5-5");
  });

  it("returns the ones asked for and refuses a model with no key", () => {
    expect(pickProviders(["gpt", "claude"], both)?.map((p) => p.id)).toEqual(["claude", "gpt"]);
    expect(pickProviders(["gpt"], both)?.map((p) => p.id)).toEqual(["gpt"]);
    expect(pickProviders(["claude", "gpt"], { ANTHROPIC_API_KEY: "k" })).toBeNull();
  });

  it("falls back to the deployment default when nothing is asked", () => {
    expect(pickProviders(undefined, both)?.map((p) => p.id)).toEqual(["claude"]);
    expect(pickProviders(undefined, { ...both, AI_PROVIDER: "both" })?.map((p) => p.id)).toEqual(["claude", "gpt"]);
    expect(pickProviders(undefined, { ...both, AI_PROVIDER: "gpt" })?.map((p) => p.id)).toEqual(["gpt"]);
    expect(pickProviders(undefined, {})).toBeNull();
  });
});

describe("cost", () => {
  it("prices known models and reports nothing for unknown ones", () => {
    expect(costUsd("claude-opus-5-5", 1_000_000, 1_000_000, {})).toBe(24);
    expect(costUsd("gpt-5.5", 1000, 1000, {})).toBeNull();
  });

  it("takes a price from the environment, including for dated model ids", () => {
    expect(priceFor("gpt-5.5", { PRICE_GPT_5_5: "1.5/12" })).toEqual([1.5, 12]);
    expect(priceFor("gpt-5.5", { PRICE_GPT_5_5: "nonsense" })).toBeNull();
    expect(priceFor("claude-opus-5-5-20270101", {})).toEqual([4, 20]);
  });

  it("has sane default limits and honours overrides", () => {
    expect(limits({})).toEqual({ maxInputTokens: 75_000, maxOutputTokens: 16_000, maxCostUsd: 2 });
    expect(limits({ MAX_COST_PER_REVIEW_USD: "0.5", MAX_INPUT_TOKENS: "-3" }).maxCostUsd).toBe(0.5);
    expect(estimateTokens("a".repeat(400))).toBe(100);
  });
});

describe("output schema", () => {
  it("requires every property and allows no extras, at every level", () => {
    const check = (node: { type?: unknown; properties?: Record<string, unknown>; required?: readonly string[]; additionalProperties?: unknown; items?: unknown }) => {
      if (node.type === "object") {
        expect(node.additionalProperties).toBe(false);
        expect([...(node.required ?? [])].sort()).toEqual(Object.keys(node.properties ?? {}).sort());
        for (const child of Object.values(node.properties ?? {})) check(child as never);
      }
      if (node.type === "array") check(node.items as never);
    };
    check(REVIEW_SCHEMA as never);
  });
});

describe("merging two models' findings", () => {
  const f = (over: Partial<Finding>): Finding => ({
    severity: "medium", category: "correctness", file: "a.ts", line: 10, side: "new",
    title: "T", evidence: "e", problem: "p", impact: "i", fix: "x", ...over,
  });
  const part = (label: string, inline: Finding[]) => ({ label, placed: { inline, summaryOnly: [], minor: [] as Finding[], dropped: 0, overCap: 0 } });

  it("treats the same line and category as one finding, credited to both", () => {
    const a = f({ title: "Claude's wording" });
    const m = mergePlaced([part("Claude", [a]), part("ChatGPT", [f({ title: "GPT's wording" })])], 10);
    expect(m.placed.inline).toEqual([a]);
    expect(m.foundBy.get(a)).toEqual(["Claude", "ChatGPT"]);
  });

  it("puts worse and agreed findings first, and applies the cap once after merging", () => {
    const m = mergePlaced([part("Claude", [f({ line: 10 }), f({ line: 30, severity: "critical" })]), part("ChatGPT", [f({ line: 10 }), f({ line: 20 })])], 2);
    expect(m.placed.inline.map((x) => x.line)).toEqual([30, 10]);
    expect(m.placed.overCap).toBe(1);
    expect(m.placed.summaryOnly).toHaveLength(1);
  });

  it("says who found a finding only when asked to", () => {
    expect(renderInline(f({}), ["Claude", "ChatGPT"])).toContain("_Found by Claude and ChatGPT_");
    expect(renderInline(f({}))).not.toContain("Found by");
  });
});
