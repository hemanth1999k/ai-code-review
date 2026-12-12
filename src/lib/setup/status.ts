import { signInEnabled } from "../auth";
import { commandWord } from "../command";
import { parseRepos, webhookTarget } from "../config";
import { limits } from "../engine/cost";
import { availableProviders } from "../engine/providers";
import type { RepoRef } from "../hosts/types";
import { applySettings, hintOf, SECRET_KEYS, SETTING_KEYS, sourceOf, storeWritable } from "../settings";

/**
 * What the guided setup has to show: which parts are done, and the current
 * value of every setting that is safe to show. Secrets come back as a hint,
 * never as the value.
 */
export interface SettingView {
  key: string;
  /** The value, or for a secret only whether it is set and its last characters. */
  value: string;
  secret: boolean;
  set: boolean;
  source: "stored" | "env" | "none";
}

export interface SetupStatus {
  steps: {
    account: boolean;
    hosts: boolean;
    repos: boolean;
    models: boolean;
    trigger: boolean;
  };
  /** Enough to review from the web page: sign-in, a host, a repository and a model. */
  complete: boolean;
  hosts: { github: boolean; bitbucket: boolean };
  models: { claude: boolean; gpt: boolean; gemini: boolean; compat: boolean };
  /** Optional services: the history store and background jobs. */
  services: { history: boolean; jobs: boolean };
  repos: RepoRef[];
  command: string;
  webhookReady: boolean;
  limits: { maxInputTokens: number; maxOutputTokens: number; maxCostUsd: number };
  storeWritable: boolean;
  settings: SettingView[];
}

export function setupStatus(env: Record<string, string | undefined> = process.env): SetupStatus {
  applySettings(env);
  const hosts = { github: !!env.GITHUB_TOKEN, bitbucket: !!env.BITBUCKET_TOKEN };
  const providers = availableProviders(env);
  const has = (id: string) => providers.some((p) => p.id === id);
  const models = { claude: has("claude"), gpt: has("gpt"), gemini: has("gemini"), compat: has("compat") };
  const repos = parseRepos(env.REVIEW_REPOS);
  const steps = {
    account: signInEnabled(env),
    hosts: hosts.github || hosts.bitbucket,
    repos: repos.length > 0 && repos.some((r) => hosts[r.host]),
    models: providers.length > 0,
    trigger: webhookTarget("github", env) !== null,
  };
  const settings: SettingView[] = [];
  const keys = [...SETTING_KEYS, ...Object.keys(env).filter((k) => /^PRICE_[A-Z0-9_]+$/.test(k))];
  for (const key of keys) {
    const raw = env[key];
    const secret = SECRET_KEYS.has(key);
    settings.push({ key, value: secret ? hintOf(raw) : (raw ?? ""), secret, set: !!raw, source: sourceOf(key, env) });
  }
  return {
    steps,
    complete: steps.account && steps.hosts && steps.repos && steps.models,
    hosts,
    models,
    services: { history: !!env.DATABASE_URL?.trim(), jobs: (env.JOBS ?? "").toLowerCase() !== "off" && !!(env.INNGEST_EVENT_KEY || env.INNGEST_DEV) },
    repos,
    command: commandWord(env),
    webhookReady: steps.trigger,
    limits: limits(env),
    storeWritable: storeWritable(),
    settings,
  };
}
