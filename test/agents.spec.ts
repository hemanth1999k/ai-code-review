import { describe, expect, it } from "vitest";

import { enabledSpecialists, SPECIALISTS, specialistModel, specialistSystem, triageModel, verifierModel } from "@/lib/engine/agents";
import { availableProviders, pickProviders, providerForRef } from "@/lib/engine/providers";
import { parseCommand } from "@/lib/command";

const all = { ANTHROPIC_API_KEY: "k", OPENAI_API_KEY: "k", GEMINI_API_KEY: "k", COMPAT_BASE_URL: "http://localhost:11434/v1", COMPAT_MODEL: "llama4" };

describe("any provider", () => {
  it("offers Gemini and a compatible endpoint when configured, in a fixed order", () => {
    expect(availableProviders(all).map((p) => p.id)).toEqual(["claude", "gpt", "gemini", "compat"]);
    expect(availableProviders({ GEMINI_API_KEY: "k" })[0].model).toBe("gemini-3.8-flash");
    // A compatible endpoint needs both an address and a model.
    expect(availableProviders({ COMPAT_BASE_URL: "https://x.example/v1" })).toEqual([]);
    expect(availableProviders({ ...all, COMPAT_LABEL: "Mistral" }).at(-1)?.label).toBe("Mistral");
  });

  it("reads provider:model references, with aliases", () => {
    expect(providerForRef("claude:claude-opus-5-5", all)?.model).toBe("claude-opus-5-5");
    expect(providerForRef("anthropic:claude-haiku-5-5", all)?.id).toBe("claude");
    expect(providerForRef("openai:gpt-5.5-mini", all)?.id).toBe("gpt");
    expect(providerForRef("google", all)?.model).toBe("gemini-3.8-flash");
    expect(providerForRef("compat:qwen3", all)?.model).toBe("qwen3");
    expect(providerForRef("nope:x", all)).toBeNull();
    expect(providerForRef("gemini:x", { ANTHROPIC_API_KEY: "k" })).toBeNull();
  });

  it("swaps model and effort without losing the provider", () => {
    const c = providerForRef("claude", all)!;
    const strong = c.with({ model: "claude-opus-5-5", effort: "high" });
    expect([strong.id, strong.model, strong.effort]).toEqual(["claude", "claude-opus-5-5", "high"]);
  });

  it("picks all, a comma list, or the default", () => {
    expect(pickProviders("all", all)?.length).toBe(4);
    expect(pickProviders(undefined, { ...all, AI_PROVIDER: "gemini,claude" })?.map((p) => p.id)).toEqual(["claude", "gemini"]);
    expect(pickProviders(undefined, { ...all, AI_PROVIDER: "all" })?.length).toBe(4);
    expect(pickProviders(["gemini"], { ANTHROPIC_API_KEY: "k" })).toBeNull();
  });

  it("understands the new words in a comment", () => {
    expect(parseCommand("/ai-review gemini deep", "/ai-review")).toEqual({ providers: ["gemini"], deep: true });
    expect(parseCommand("/ai-review all", "/ai-review")).toEqual({ providers: "all" });
    expect(parseCommand("/ai-review compat", "/ai-review")).toEqual({ providers: ["compat"] });
  });
});

describe("the review team", () => {
  const claude = providerForRef("claude", all)!;
  const gpt = providerForRef("gpt", all)!;

  it("runs every specialist unless told otherwise", () => {
    expect(enabledSpecialists({})).toEqual(["security", "correctness", "reliability", "bloat"]);
    expect(enabledSpecialists({ AGENTS: "security, bloat, nonsense" })).toEqual(["security", "bloat"]);
    expect(enabledSpecialists({ AGENTS: "nonsense" })).toHaveLength(4);
  });

  it("gives each specialist its own brief, categories and the deep tools only in a deep review", () => {
    const sec = specialistSystem(SPECIALISTS.security, true, ["git_log", "check_dependency"]);
    expect(sec).toContain("security specialist");
    expect(sec).toContain("Only report findings in these categories: security.");
    expect(sec).toContain("check_dependency");
    expect(specialistSystem(SPECIALISTS.security, false)).not.toContain("search_code");
    expect(specialistSystem(SPECIALISTS.bloat, false)).toContain("bloat, maintainability");
  });

  it("uses the picked model for specialists, a cheaper sibling for triage and bloat, effort per role", () => {
    expect(specialistModel("security", claude, all)).toMatchObject({ model: "claude-sonnet-5-5", effort: "high" });
    expect(specialistModel("bloat", claude, all)).toMatchObject({ model: "claude-haiku-5-5", effort: "low" });
    expect(specialistModel("bloat", gpt, all).model).toBe("gpt-5.5");
    expect(triageModel([claude], all)).toMatchObject({ model: "claude-haiku-5-5", effort: "low" });
  });

  it("honours MODEL_<ROLE> and EFFORT_<ROLE>", () => {
    const env = { ...all, MODEL_SECURITY: "gemini:gemini-pro-x", EFFORT_SECURITY: "max", MODEL_TRIAGE: "compat" };
    expect(specialistModel("security", claude, env)).toMatchObject({ id: "gemini", model: "gemini-pro-x", effort: "max" });
    expect(triageModel([claude], env)?.id).toBe("compat");
  });

  it("verifies with a strong model first, a different provider second", () => {
    // ChatGPT found it: Claude Opus, another provider and strong, checks.
    expect(verifierModel([gpt], availableProviders(all), all)).toMatchObject({ id: "claude", model: "claude-opus-5-5", effort: "high" });
    // Claude found it: Opus still beats an unknown-strength other provider.
    expect(verifierModel([claude], availableProviders(all), all)).toMatchObject({ id: "claude", model: "claude-opus-5-5" });
    // No known strong model anywhere: another provider cross-checks.
    const noClaude = { OPENAI_API_KEY: "k", GEMINI_API_KEY: "k" };
    expect(verifierModel([providerForRef("gpt", noClaude)!], availableProviders(noClaude), noClaude)).toMatchObject({ id: "gemini", effort: "high" });
    const onlyClaude = { ANTHROPIC_API_KEY: "k" };
    expect(verifierModel([claude], availableProviders(onlyClaude), onlyClaude)).toMatchObject({ id: "claude", model: "claude-opus-5-5" });
    expect(verifierModel([claude], availableProviders(all), { ...all, VERIFY: "off" })).toBeNull();
    expect(verifierModel([claude], availableProviders(all), { ...all, MODEL_VERIFIER: "gemini:g" })?.id).toBe("gemini");
  });
});
