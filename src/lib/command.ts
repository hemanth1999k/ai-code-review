import { createHmac, timingSafeEqual } from "node:crypto";

import type { ProviderId } from "./engine/providers";

/**
 * Both code hosts sign a webhook body the same way: HMAC-SHA256 with the
 * shared secret, sent as "sha256=<hex>". Only the header name differs.
 */
export function verifySignature(rawBody: string, header: string | null, secret: string | undefined): boolean {
  if (!secret || !header) return false;
  const [method, hex] = header.split("=");
  if (method !== "sha256" || !hex || !/^[0-9a-f]{64}$/i.test(hex)) return false;
  const want = createHmac("sha256", secret).update(rawBody, "utf8").digest();
  const got = Buffer.from(hex, "hex");
  return got.length === want.length && timingSafeEqual(got, want);
}

export interface Command {
  /** Models named in the comment, or "all" that have a key. Absent means the deployment's default. */
  providers?: ProviderId[] | "all";
  /** "deep": also look through the rest of the repository. */
  deep?: boolean;
}

const PROVIDER_WORDS: Record<string, ProviderId[] | "all"> = {
  claude: ["claude"],
  gpt: ["gpt"],
  chatgpt: ["gpt"],
  openai: ["gpt"],
  gemini: ["gemini"],
  compat: ["compat"],
  both: ["claude", "gpt"],
  all: "all",
};

const DEFAULT_COMMAND = "/ai-review";

/** The trigger people type. A slash command, so it never pings a real account. */
export function commandWord(env: Record<string, string | undefined> = process.env): string {
  const w = (env.REVIEW_COMMAND ?? "").trim();
  return /^[/!@]?[A-Za-z][A-Za-z0-9_-]{1,30}$/.test(w) ? w : DEFAULT_COMMAND;
}

/**
 * "/ai-review", optionally followed by a model ("/ai-review gpt", or
 * "/ai-review both" for Claude and ChatGPT side by side) and by "deep" to also
 * look through the rest of the repository ("/ai-review deep",
 * "/ai-review deep both"), in either order. It must be a line of its own, so
 * quoting the command mid-sentence does nothing. A word it does not know makes
 * the whole line not a command, rather than a guess.
 */
export function parseCommand(text: string, word = commandWord()): Command | null {
  const escaped = word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const re = new RegExp(`^\\s*${escaped}((?:\\s+[a-z]+){0,2})\\s*$`, "i");
  for (const line of text.split("\n")) {
    const m = re.exec(line);
    if (!m) continue;
    const command: Command = {};
    for (const arg of m[1].toLowerCase().split(/\s+/).filter(Boolean)) {
      if (arg === "deep" && !command.deep) command.deep = true;
      else if (PROVIDER_WORDS[arg] && !command.providers) command.providers = PROVIDER_WORDS[arg];
      else return null;
    }
    return command;
  }
  return null;
}
