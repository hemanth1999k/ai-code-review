import { anthropicProvider } from "./anthropic";
import { geminiProvider } from "./gemini";
import { compatProvider, openaiProvider } from "./openai";
import { isEffort, isProviderId, PROVIDER_IDS, type ModelOptions, type Provider, type ProviderId } from "./types";

export type { Completion, CompletionRequest, Effort, OutputSchema, Provider, ProviderId } from "./types";
export { isProviderId, PROVIDER_IDS, ProviderError } from "./types";

type Env = Record<string, string | undefined>;

type Factory = (env: Env, opts?: ModelOptions) => Provider | null;

const BUILT_IN: Record<ProviderId, Factory> = {
  claude: anthropicProvider,
  gpt: openaiProvider,
  gemini: geminiProvider,
  compat: compatProvider,
};
const overrides: Partial<Record<ProviderId, Factory>> = {};

/** For tests and the eval's dry run: answer for a provider with a fake. null puts the real one back. */
export function overrideProvider(id: ProviderId, factory: Factory | null): void {
  if (factory) overrides[id] = factory;
  else delete overrides[id];
}

const FACTORIES = new Proxy(BUILT_IN, { get: (target, id: ProviderId) => overrides[id] ?? target[id] });

/** Every provider that has a key, in a fixed order: Claude, ChatGPT, Gemini, compatible. */
export function availableProviders(env: Env = process.env): Provider[] {
  return PROVIDER_IDS.map((id) => FACTORIES[id](env)).filter((p): p is Provider => p !== null);
}

/** Names people may use for a provider, in a model reference or a comment. */
const ALIASES: Record<string, ProviderId> = {
  claude: "claude",
  anthropic: "claude",
  gpt: "gpt",
  chatgpt: "gpt",
  openai: "gpt",
  gemini: "gemini",
  google: "gemini",
  compat: "compat",
  compatible: "compat",
};
export const providerAlias = (word: string): ProviderId | null => ALIASES[word.toLowerCase()] ?? null;

/**
 * "provider:model", e.g. "claude:claude-opus-5-5", "openai:gpt-5.5",
 * "gemini:gemini-3.8-flash", "compat:mistral-large-latest". A bare provider
 * ("gemini") means its default model. Null when the provider is unknown or has
 * no key.
 */
export function providerForRef(ref: string, env: Env = process.env, opts: ModelOptions = {}): Provider | null {
  const at = ref.indexOf(":");
  const id = providerAlias(at === -1 ? ref.trim() : ref.slice(0, at).trim());
  if (!id) return null;
  const model = at === -1 ? undefined : ref.slice(at + 1).trim() || undefined;
  return FACTORIES[id](env, { ...opts, model: model ?? opts.model });
}

/**
 * The ones asked for, in the fixed order. With nothing asked, AI_PROVIDER
 * decides (a provider, a comma list, "both" for Claude and ChatGPT, or "all"),
 * else the first that has a key. A model that was asked for but has no key is
 * an error, never a silent swap: null.
 */
export function pickProviders(ids: ProviderId[] | "all" | undefined, env: Env = process.env): Provider[] | null {
  const all = availableProviders(env);
  if (ids === "all") return all.length ? all : null;
  let want = ids && ids.length ? [...new Set(ids)] : undefined;
  if (!want) {
    const d = (env.AI_PROVIDER ?? "").trim().toLowerCase();
    if (d === "all") return all.length ? all : null;
    if (d === "both") return all.length ? all.filter((p) => p.id === "claude" || p.id === "gpt") : null;
    const listed = d
      .split(",")
      .map((w) => providerAlias(w.trim()))
      .filter((x): x is ProviderId => x !== null);
    want = listed.length ? listed : undefined;
    if (!want) return all.length ? [all[0]] : null;
  }
  const picked = all.filter((p) => want.includes(p.id));
  return picked.length === want.length ? picked : null;
}

/** The one asked for, else AI_PROVIDER, else the first that has a key. */
export function pickProvider(id: ProviderId | undefined, env: Env = process.env): Provider | null {
  const all = availableProviders(env);
  const want = id ?? (isProviderId(env.AI_PROVIDER) ? env.AI_PROVIDER : undefined);
  return all.find((p) => p.id === want) ?? (id ? null : (all[0] ?? null));
}

export { isEffort };
