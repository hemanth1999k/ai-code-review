import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { cleanSettings, isSettingKey, readStored, resetSettingsCache, saveSettings } from "@/lib/settings";
import { setupStatus } from "@/lib/setup/status";

let dir: string;
let file: string;

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), "acr-settings-"));
  file = path.join(dir, "settings.json");
  resetSettingsCache();
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
  resetSettingsCache();
});

describe("settings store", () => {
  it("accepts only known keys and PRICE_<MODEL>, dropping blanks and non-strings", () => {
    expect(cleanSettings({ GITHUB_TOKEN: " t ", PRICE_GPT_5_5: "1/2", NOPE: "x", MAX_INPUT_TOKENS: 5, OPENAI_MODEL: "  " })).toEqual({ GITHUB_TOKEN: "t", PRICE_GPT_5_5: "1/2" });
    expect(isSettingKey("ADMIN_PASSWORD")).toBe(true);
    expect(isSettingKey("PRICE_CLAUDE_OPUS_5_5")).toBe(true);
    expect(isSettingKey("PATH")).toBe(false);
    expect(isSettingKey("PRICE_")).toBe(false);
  });

  it("writes the file owner-only, updates the running environment, and removes keys set to empty", () => {
    const env: Record<string, string | undefined> = {};
    expect(saveSettings({ REVIEW_REPOS: "github:acme/web", GITHUB_TOKEN: "ghp_x" }, env, file)).toEqual({ persisted: true });
    expect(env.GITHUB_TOKEN).toBe("ghp_x");
    expect(JSON.parse(readFileSync(file, "utf8"))).toEqual({ REVIEW_REPOS: "github:acme/web", GITHUB_TOKEN: "ghp_x" });
    expect(statSync(file).mode & 0o777).toBe(0o600);

    expect(saveSettings({ GITHUB_TOKEN: "" }, env, file).persisted).toBe(true);
    expect(env.GITHUB_TOKEN).toBeUndefined();
    expect(readStored(file)).toEqual({ REVIEW_REPOS: "github:acme/web" });
  });

  it("reports when the file cannot be written but still applies the values", () => {
    const env: Record<string, string | undefined> = {};
    // A folder cannot be made under a file, so nothing persists; the process still has the value.
    writeFileSync(path.join(dir, "nope.txt"), "");
    const r = saveSettings({ OPENAI_MODEL: "gpt-5.5" }, env, path.join(dir, "nope.txt", "settings.json"));
    expect(r.persisted).toBe(false);
    expect(env.OPENAI_MODEL).toBe("gpt-5.5");
  });

  it("ignores a malformed file", () => {
    const bad = path.join(dir, "bad.json");
    writeFileSync(bad, "{not json");
    expect(readStored(bad)).toEqual({});
  });
});

describe("setup status", () => {
  it("says what is done, never shows a secret, and is complete with one host, one repo on that host and one model", () => {
    const env: Record<string, string | undefined> = { SETTINGS_FILE: file, GITHUB_TOKEN: "github_pat_abcdef123456", REVIEW_REPOS: "bitbucket:acme/web", ADMIN_PASSWORD: "pw", SESSION_SECRET: "s" };
    let s = setupStatus(env);
    expect(s.steps).toEqual({ account: true, hosts: true, repos: false, models: false, trigger: false });
    expect(s.complete).toBe(false);
    expect(s.settings.find((x) => x.key === "GITHUB_TOKEN")).toMatchObject({ set: true, secret: true, value: "…3456", source: "env" });

    env.REVIEW_REPOS = "github:acme/web";
    env.ANTHROPIC_API_KEY = "sk-ant-1234567890";
    s = setupStatus(env);
    expect(s.steps.repos).toBe(true);
    expect(s.models).toEqual({ claude: true, gpt: false, gemini: false, compat: false });
    expect(s.complete).toBe(true);
    expect(s.repos).toEqual([{ host: "github", owner: "acme", repo: "web" }]);
    expect(JSON.stringify(s)).not.toContain("sk-ant-1234567890");
  });
});
