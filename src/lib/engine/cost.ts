/**
 * What a review costs, in US dollars. Prices are per million tokens and can be
 * overridden without a deploy: PRICE_<MODEL>=in/out, with the model id
 * upper-cased and every non-alphanumeric turned into "_".
 *   e.g. PRICE_CLAUDE_OPUS_5_5=4/20
 * A model with no known price reports no cost rather than a made-up one.
 */
const PRICES: Record<string, [number, number]> = {
  "claude-opus-5-5": [4, 20],
  "claude-sonnet-5-5": [2, 10],
  "claude-haiku-5-5": [0.1, 0.5],
  "claude-fable-5-2": [8, 40],
};

const envKey = (model: string) => `PRICE_${model.toUpperCase().replace(/[^A-Z0-9]/g, "_")}`;

export function priceFor(model: string, env: Record<string, string | undefined> = process.env): [number, number] | null {
  const raw = env[envKey(model)];
  if (raw) {
    const [i, o] = raw.split("/").map(Number);
    if (Number.isFinite(i) && Number.isFinite(o) && i >= 0 && o >= 0) return [i, o];
  }
  // A dated or suffixed id ("gpt-5.5-2026-04-23") is priced as its base model.
  const base = Object.keys(PRICES).find((k) => model === k || model.startsWith(`${k}-`));
  return base ? PRICES[base] : null;
}

export function costUsd(model: string, inputTokens: number, outputTokens: number, env: Record<string, string | undefined> = process.env): number | null {
  const p = priceFor(model, env);
  return p ? (inputTokens * p[0] + outputTokens * p[1]) / 1_000_000 : null;
}

export interface Usage {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens?: number;
  cacheWriteTokens?: number;
}

/** Cost with cached input counted at its own rate: reads at a tenth, writes at a quarter more. */
export function usageCostUsd(model: string, u: Usage, env: Record<string, string | undefined> = process.env): number | null {
  const p = priceFor(model, env);
  if (!p) return null;
  const read = u.cacheReadTokens ?? 0;
  const write = u.cacheWriteTokens ?? 0;
  const plain = Math.max(0, u.inputTokens - read - write);
  return ((plain + read * 0.1 + write * 1.25) * p[0] + u.outputTokens * p[1]) / 1_000_000;
}

/** Rough size of a prompt before it is sent: about four characters to a token. */
export const estimateTokens = (text: string) => Math.ceil(text.length / 4);

export interface Limits {
  maxInputTokens: number;
  maxOutputTokens: number;
  maxCostUsd: number;
}

const num = (v: string | undefined, fallback: number) => {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : fallback;
};

export const limits = (env: Record<string, string | undefined> = process.env): Limits => ({
  // The size is estimated before sending and runs about a quarter low, so this
  // keeps a full prompt near 100k real tokens: the main lever on what a review costs.
  maxInputTokens: num(env.MAX_INPUT_TOKENS, 75_000),
  maxOutputTokens: num(env.MAX_OUTPUT_TOKENS, 16_000),
  maxCostUsd: num(env.MAX_COST_PER_REVIEW_USD, 2),
});
