/** Small helpers for client components. Nothing here touches the server directly. */
export async function postJson<T>(url: string, body: unknown): Promise<T> {
  const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const d = (await r.json().catch(() => ({}))) as T & { error?: string };
  if (!r.ok) throw new Error(d.error ?? `The server answered ${r.status}.`);
  return d;
}

export async function getJson<T>(url: string): Promise<T> {
  const r = await fetch(url, { cache: 'no-store' });
  const d = (await r.json().catch(() => ({}))) as T & { error?: string };
  if (!r.ok) throw new Error(d.error ?? `The server answered ${r.status}.`);
  return d;
}

/** 32 random bytes as hex, made in this browser. */
export function randomHex(bytes = 32): string {
  const a = new Uint8Array(bytes);
  crypto.getRandomValues(a);
  return [...a].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** A password without look-alike characters, made in this browser. */
export function randomPassword(len = 14): string {
  const chars = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const a = new Uint32Array(len);
  crypto.getRandomValues(a);
  return [...a].map((n) => chars[n % chars.length]).join('');
}

export const errorText = (e: unknown, fallback: string) => (e instanceof Error ? e.message : fallback);

/** Built-in prices per million tokens, in/out, mirrored from src/lib/engine/cost.ts for the estimate shown in setup. */
export const CLAUDE_PRICES: Record<string, [number, number]> = {
  'claude-opus-5-5': [4, 20],
  'claude-sonnet-5-5': [2, 10],
  'claude-haiku-5-5': [0.1, 0.5],
  'claude-fable-5-2': [8, 40],
};

export const CLAUDE_MODELS: { id: string; label: string }[] = [
  { id: 'claude-opus-5-5', label: 'claude-opus-5-5 · best review' },
  { id: 'claude-sonnet-5-5', label: 'claude-sonnet-5-5 · half the price' },
  { id: 'claude-haiku-5-5', label: 'claude-haiku-5-5 · cheapest' },
  { id: 'claude-fable-5-2', label: 'claude-fable-5-2 · frontier' },
];

export const priceKey = (model: string) => `PRICE_${model.toUpperCase().replace(/[^A-Z0-9]/g, '_')}`;

/** Rough cost of a medium pull request (14 files, 500 lines) for one model: about 64k in, 2.7k out. */
export function mediumReviewUsd(price: [number, number] | null, outTokens = 2700): number | null {
  return price ? (63_700 * price[0] + outTokens * price[1]) / 1e6 : null;
}

export const money = (n: number | null, d?: number) => (n === null ? '—' : '$' + n.toFixed(d ?? (n < 0.1 ? 3 : 2)));
