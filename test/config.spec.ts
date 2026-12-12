import { createHmac } from "node:crypto";

import { describe, expect, it } from "vitest";

import { cleanName, roleForPassword, signInEnabled, signSession, verifySession } from "@/lib/auth";
import { commandWord, parseCommand, verifySignature } from "@/lib/command";
import { isAllowedRepo, parseRepos, webhookTarget } from "@/lib/config";
import { parsePullRequestUrl } from "@/lib/pr-url";

describe("repository list", () => {
  it("reads host:owner/repo entries from both hosts, dropping duplicates", () => {
    expect(parseRepos(" bitbucket:acme/web , github:acme/api,GitHub:Acme/API")).toEqual([
      { host: "bitbucket", owner: "acme", repo: "web" },
      { host: "github", owner: "acme", repo: "api" },
    ]);
  });

  it("drops entries with no host, an unknown host, or the wrong shape", () => {
    expect(parseRepos("acme/web, gitlab:acme/web, github:acme, github:a/b/c, github:../etc/passwd, github:ok/repo")).toEqual([
      { host: "github", owner: "ok", repo: "repo" },
    ]);
    expect(parseRepos(undefined)).toEqual([]);
  });

  it("allows only listed repositories, and never the same name on the other host", () => {
    const list = parseRepos("github:acme/web");
    expect(isAllowedRepo({ host: "github", owner: "Acme", repo: "Web" }, list)).toBe(true);
    expect(isAllowedRepo({ host: "bitbucket", owner: "acme", repo: "web" }, list)).toBe(false);
    expect(isAllowedRepo({ host: "github", owner: "acme", repo: "other" }, list)).toBe(false);
  });
});

describe("webhook target", () => {
  it("builds one address per host from a public https origin and a secret", () => {
    const env = { WEBHOOK_BASE_URL: "https://review.example.com/", WEBHOOK_SECRET: "s" };
    expect(webhookTarget("github", env)).toEqual({ url: "https://review.example.com/api/webhooks/github", secret: "s" });
    expect(webhookTarget("bitbucket", env)?.url).toBe("https://review.example.com/api/webhooks/bitbucket");
  });

  it("refuses a missing secret, localhost, plain http, a path, and nonsense", () => {
    expect(webhookTarget("github", {})).toBeNull();
    expect(webhookTarget("github", { WEBHOOK_BASE_URL: "https://review.example.com" })).toBeNull();
    for (const base of ["http://review.example.com", "https://localhost:3000", "https://review.example.com/app", "not a url"]) {
      expect(webhookTarget("github", { WEBHOOK_BASE_URL: base, WEBHOOK_SECRET: "s" })).toBeNull();
    }
  });
});

describe("pull request links", () => {
  it("reads Bitbucket and GitHub links", () => {
    expect(parsePullRequestUrl("https://bitbucket.org/acme/web/pull-requests/123")).toEqual({ host: "bitbucket", owner: "acme", repo: "web", number: 123 });
    expect(parsePullRequestUrl(" https://github.com/acme/api/pull/7/files ")).toEqual({ host: "github", owner: "acme", repo: "api", number: 7 });
  });

  it("refuses other hosts, plain http, the other host's path shape, and non-pull-request links", () => {
    for (const bad of [
      "https://evil.example.com/acme/web/pull/1",
      "https://github.com.evil.com/acme/web/pull/1",
      "http://github.com/acme/web/pull/1",
      "https://github.com/acme/web/pull-requests/1",
      "https://bitbucket.org/acme/web/pull/1",
      "https://github.com/acme/web/issues/1",
      "https://github.com/acme/web/pull/0",
      "not a link",
    ]) expect(parsePullRequestUrl(bad)).toBeNull();
  });
});

describe("webhook signature", () => {
  const body = '{"a":1}';
  const sign = (b: string, secret: string) => `sha256=${createHmac("sha256", secret).update(b).digest("hex")}`;

  it("accepts the right signature and nothing else", () => {
    expect(verifySignature(body, sign(body, "s3cret"), "s3cret")).toBe(true);
    expect(verifySignature(body, sign(body, "other"), "s3cret")).toBe(false);
    expect(verifySignature('{"a":2}', sign(body, "s3cret"), "s3cret")).toBe(false);
    expect(verifySignature(body, null, "s3cret")).toBe(false);
    expect(verifySignature(body, sign(body, "s3cret"), undefined)).toBe(false);
    expect(verifySignature(body, sign(body, "s3cret").replace("sha256", "sha1"), "s3cret")).toBe(false);
    expect(verifySignature(body, "sha256=zz", "s3cret")).toBe(false);
  });
});

describe("the review command", () => {
  it("is /ai-review by default, on a line of its own, with an optional model", () => {
    expect(parseCommand("/ai-review", "/ai-review")).toEqual({});
    expect(parseCommand("  /AI-Review  ", "/ai-review")).toEqual({});
    expect(parseCommand("looks ok\n/ai-review gpt\nthanks", "/ai-review")).toEqual({ providers: ["gpt"] });
    expect(parseCommand("/ai-review both", "/ai-review")).toEqual({ providers: ["claude", "gpt"] });
  });

  it("ignores the command mid-sentence, unknown models and other text", () => {
    expect(parseCommand("should we run /ai-review here?", "/ai-review")).toBeNull();
    expect(parseCommand("/ai-review llama", "/ai-review")).toBeNull();
    expect(parseCommand("/ai-reviewer", "/ai-review")).toBeNull();
    expect(parseCommand("LGTM", "/ai-review")).toBeNull();
  });

  it("takes deep, with or without a model, in either order", () => {
    expect(parseCommand("/ai-review deep", "/ai-review")).toEqual({ deep: true });
    expect(parseCommand("/ai-review deep both", "/ai-review")).toEqual({ deep: true, providers: ["claude", "gpt"] });
    expect(parseCommand("/ai-review gpt deep", "/ai-review")).toEqual({ deep: true, providers: ["gpt"] });
    expect(parseCommand("/ai-review deep deep", "/ai-review")).toBeNull();
    expect(parseCommand("/ai-review claude gpt", "/ai-review")).toBeNull();
    expect(parseCommand("/ai-review deep both now", "/ai-review")).toBeNull();
  });

  it("can be renamed, and falls back to the default for an unsafe name", () => {
    expect(commandWord({})).toBe("/ai-review");
    expect(commandWord({ REVIEW_COMMAND: "!review" })).toBe("!review");
    expect(commandWord({ REVIEW_COMMAND: ".* anything" })).toBe("/ai-review");
    expect(parseCommand("!review claude", "!review")).toEqual({ providers: ["claude"] });
  });
});

describe("sign-in", () => {
  const env = { ADMIN_PASSWORD: "admin-pw", REVIEWER_PASSWORD: "reviewer-pw", SESSION_SECRET: "secret" };

  it("maps each password to its role and refuses everything else", () => {
    expect(roleForPassword("admin-pw", env)).toBe("admin");
    expect(roleForPassword("reviewer-pw", env)).toBe("reviewer");
    expect(roleForPassword("nope", env)).toBeNull();
    expect(roleForPassword("", env)).toBeNull();
    expect(roleForPassword("", { ADMIN_PASSWORD: "" })).toBeNull();
  });

  it("is off until both the admin password and the session secret are set", () => {
    expect(signInEnabled(env)).toBe(true);
    expect(signInEnabled({ ADMIN_PASSWORD: "x" })).toBe(false);
    expect(signInEnabled({ SESSION_SECRET: "x" })).toBe(false);
  });

  it("issues a session that verifies, and rejects tampering, the wrong secret and expiry", () => {
    const now = 1_700_000_000_000;
    const token = signSession({ role: "reviewer", name: "Sam" }, "secret", now);
    expect(verifySession(token, "secret", now + 1000)).toEqual({ role: "reviewer", name: "Sam" });
    expect(verifySession(token, "other", now + 1000)).toBeNull();
    expect(verifySession(token, "secret", now + 13 * 3_600_000)).toBeNull();
    expect(verifySession(undefined, "secret")).toBeNull();
    expect(verifySession("garbage", "secret")).toBeNull();

    // Swapping in an admin payload without re-signing must fail.
    const forged = Buffer.from(JSON.stringify({ r: "admin", n: "Sam", e: now + 3_600_000 })).toString("base64url");
    expect(verifySession(`${forged}.${token.split(".")[1]}`, "secret", now + 1000)).toBeNull();
  });

  it("cleans the display name", () => {
    expect(cleanName("  Sam <script> ")).toBe("Sam script");
    expect(cleanName("")).toBe("someone");
    expect(cleanName("x".repeat(100))).toHaveLength(60);
  });
});
