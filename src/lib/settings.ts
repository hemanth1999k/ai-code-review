import { existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import path from "node:path";

/**
 * Where settings come from.
 *
 * Every setting is still an environment variable as far as the engine is
 * concerned. What this file adds is a second source: a JSON file written by
 * the guided setup, .data/settings.json, which is loaded into process.env the
 * first time anything asks. A value saved in the app wins over one in the
 * environment, so the setup page can change a running server without a
 * restart. On a host with no writable disk (most serverless platforms) the
 * values still apply to the running process, and the page shows them as
 * variables to copy into the host's own settings.
 *
 * The file holds tokens and keys in plain text. It is created with owner-only
 * permissions and is in .gitignore. Keep it out of backups you share.
 */
export const SETTING_KEYS = [
  "REVIEW_REPOS",
  "GITHUB_TOKEN",
  "BITBUCKET_TOKEN",
  "ANTHROPIC_API_KEY",
  "OPENAI_API_KEY",
  "AI_PROVIDER",
  "ANTHROPIC_MODEL",
  "ANTHROPIC_EFFORT",
  "OPENAI_MODEL",
  "MAX_COST_PER_REVIEW_USD",
  "MAX_INPUT_TOKENS",
  "MAX_OUTPUT_TOKENS",
  "MAX_INLINE_COMMENTS",
  "MIN_SEVERITY",
  "LARGE_CHANGE_LINES",
  "WEBHOOK_BASE_URL",
  "WEBHOOK_SECRET",
  "REVIEW_COMMAND",
  "ADMIN_PASSWORD",
  "REVIEWER_PASSWORD",
  "SESSION_SECRET",
  // v3: more providers
  "GEMINI_API_KEY",
  "GEMINI_MODEL",
  "GEMINI_EFFORT",
  "OPENAI_EFFORT",
  "COMPAT_BASE_URL",
  "COMPAT_API_KEY",
  "COMPAT_MODEL",
  "COMPAT_LABEL",
  "COMPAT_STRUCTURED",
  // v3: the review team
  "REVIEW_MODE",
  "AGENTS",
  "TRIAGE",
  "VERIFY",
  "VERIFY_MAX_FINDINGS",
  "MODEL_TRIAGE",
  "MODEL_SECURITY",
  "MODEL_CORRECTNESS",
  "MODEL_RELIABILITY",
  "MODEL_BLOAT",
  "MODEL_VERIFIER",
  "EFFORT_VERIFIER",
  // v3: deep review
  "DEEP_MAX_CLONE_MB",
  "DEEP_MAX_FILES",
  "DEEP_MAX_LOOKUPS",
  "DEEP_MAX_ROUNDS",
  "DEEP_HISTORY_DEPTH",
  "DEPENDENCY_CHECK",
  // v3: history and background jobs
  "DATABASE_URL",
  "INNGEST_EVENT_KEY",
  "INNGEST_SIGNING_KEY",
] as const;
export type SettingKey = (typeof SETTING_KEYS)[number];

/** Keys whose value is never sent back to a browser. */
export const SECRET_KEYS = new Set<string>([
  "GITHUB_TOKEN", "BITBUCKET_TOKEN", "ANTHROPIC_API_KEY", "OPENAI_API_KEY", "WEBHOOK_SECRET", "ADMIN_PASSWORD", "REVIEWER_PASSWORD", "SESSION_SECRET",
  "GEMINI_API_KEY", "COMPAT_API_KEY", "DATABASE_URL", "INNGEST_EVENT_KEY", "INNGEST_SIGNING_KEY",
]);

const PRICE_KEY = /^PRICE_[A-Z0-9_]{1,60}$/;

/** A key the setup page may write: one of the known settings, or a PRICE_<MODEL> override. */
export const isSettingKey = (k: string): boolean => (SETTING_KEYS as readonly string[]).includes(k) || PRICE_KEY.test(k);

export type Settings = Record<string, string>;

export const settingsFile = (env: Record<string, string | undefined> = process.env) =>
  env.SETTINGS_FILE?.trim() || path.join(process.cwd(), ".data", "settings.json");

/** Keeps only allowed keys with string values; blanks are dropped so they fall back to the environment. */
export function cleanSettings(input: unknown): Settings {
  const out: Settings = {};
  if (!input || typeof input !== "object") return out;
  for (const [k, v] of Object.entries(input as Record<string, unknown>)) {
    if (!isSettingKey(k) || typeof v !== "string") continue;
    const value = v.trim();
    if (value) out[k] = value;
  }
  return out;
}

let loaded: Settings | null = null;

/** Reads the file once per process. Missing or unreadable means no stored settings. */
export function readStored(file = settingsFile()): Settings {
  try {
    if (!existsSync(file)) return {};
    return cleanSettings(JSON.parse(readFileSync(file, "utf8")));
  } catch {
    return {};
  }
}

/** Puts stored settings into process.env. Safe to call anywhere, any number of times. */
export function applySettings(env: Record<string, string | undefined> = process.env): Settings {
  if (loaded) return loaded;
  loaded = readStored();
  for (const [k, v] of Object.entries(loaded)) env[k] = v;
  return loaded;
}

export interface SaveResult {
  /** True when the file was written; false when only the running process was updated. */
  persisted: boolean;
  reason?: string;
}

/**
 * Merges a patch into the stored settings, writes the file and updates the
 * running process. A key set to "" is removed from the store; the environment
 * value, if any, is then what the app sees after the next restart, so it is
 * cleared from process.env only when the environment has nothing for it.
 */
export function saveSettings(patch: Record<string, string>, env: Record<string, string | undefined> = process.env, file = settingsFile()): SaveResult {
  const current = { ...applySettings(env) };
  for (const [k, raw] of Object.entries(patch)) {
    if (!isSettingKey(k)) continue;
    const v = raw.trim();
    if (v) {
      current[k] = v;
      env[k] = v;
    } else {
      delete current[k];
      delete env[k];
    }
  }
  loaded = current;
  try {
    mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    writeFileSync(file, JSON.stringify(current, null, 2) + "\n", { mode: 0o600 });
    return { persisted: true };
  } catch (err) {
    return { persisted: false, reason: err instanceof Error && "code" in err ? String((err as { code?: string }).code) : "write failed" };
  }
}

let writable: boolean | null = null;

/** Whether the store can be written here, probed once per process without writing anything that stays. */
export function storeWritable(file = settingsFile()): boolean {
  if (writable !== null) return writable;
  writable = probeWritable(file);
  return writable;
}

function probeWritable(file: string): boolean {
  try {
    mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    const probe = path.join(path.dirname(file), `.probe-${process.pid}`);
    writeFileSync(probe, "", { mode: 0o600 });
    unlinkSync(probe);
    return true;
  } catch {
    return false;
  }
}

/** Where a key's current value comes from, for display. */
export function sourceOf(key: string, env: Record<string, string | undefined> = process.env): "stored" | "env" | "none" {
  const stored = applySettings(env);
  if (stored[key]) return "stored";
  return env[key] ? "env" : "none";
}

/** The last four characters of a secret, enough to recognise it and nothing more. */
export const hintOf = (value: string | undefined) => (value && value.length >= 8 ? `…${value.slice(-4)}` : value ? "set" : "");

/** Forget the cached file so the next call re-reads it. Tests only. */
export function resetSettingsCache() {
  loaded = null;
  writable = null;
}
