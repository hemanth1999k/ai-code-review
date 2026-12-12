import { describe, expect, it } from "vitest";

import { bitbucket, readBitbucketEvent, safeBitbucketUrl } from "@/lib/hosts/bitbucket";
import { github, nextLink, readGithubEvent, safeGithubUrl } from "@/lib/hosts/github";

const headers = (h: Record<string, string>) => new Headers(h);

describe("Bitbucket", () => {
  it("reads a pull request comment", () => {
    const r = readBitbucketEvent(headers({ "x-event-key": "pullrequest:comment_created" }), {
      repository: { full_name: "acme/web" },
      pullrequest: { id: 644 },
      comment: { content: { raw: "/ai-review" }, user: { account_id: "557058:abc", display_name: "Sam" } },
    });
    expect(r).toEqual({ kind: "comment", event: { ref: { host: "bitbucket", owner: "acme", repo: "web", number: 644 }, text: "/ai-review", actorId: "557058:abc", actorName: "Sam" } });
  });

  it("ignores other events and malformed payloads", () => {
    expect(readBitbucketEvent(headers({ "x-event-key": "repo:push" }), {}).kind).toBe("ignore");
    expect(readBitbucketEvent(headers({ "x-event-key": "pullrequest:comment_created" }), { repository: { full_name: "x" } }).kind).toBe("ignore");
  });

  it("follows links only on its own API host", () => {
    expect(safeBitbucketUrl("https://api.bitbucket.org/2.0/x?page=2")).toContain("page=2");
    expect(safeBitbucketUrl("https://evil.example.com/2.0/x")).toBeNull();
    expect(safeBitbucketUrl("http://api.bitbucket.org/2.0/x")).toBeNull();
    expect(safeBitbucketUrl(undefined)).toBeNull();
  });
});

describe("GitHub", () => {
  const payload = (over: Record<string, unknown> = {}) => ({
    action: "created",
    repository: { full_name: "acme/api" },
    issue: { number: 7, pull_request: { url: "x" } },
    comment: { body: "/ai-review both", user: { login: "sam", type: "User" } },
    ...over,
  });
  const event = headers({ "x-github-event": "issue_comment" });

  it("reads a comment on a pull request", () => {
    expect(readGithubEvent(event, payload())).toEqual({
      kind: "comment",
      event: { ref: { host: "github", owner: "acme", repo: "api", number: 7 }, text: "/ai-review both", actorId: "sam", actorName: "sam" },
    });
  });

  it("ignores pings, edits, plain issues, bots and other events", () => {
    expect(readGithubEvent(headers({ "x-github-event": "ping" }), {})).toEqual({ kind: "ignore", reason: "ping" });
    expect(readGithubEvent(headers({ "x-github-event": "push" }), {}).kind).toBe("ignore");
    expect(readGithubEvent(event, payload({ action: "edited" })).kind).toBe("ignore");
    expect(readGithubEvent(event, payload({ issue: { number: 7 } }))).toEqual({ kind: "ignore", reason: "not a pull request" });
    expect(readGithubEvent(event, payload({ comment: { body: "/ai-review", user: { login: "x[bot]", type: "Bot" } } }))).toEqual({ kind: "ignore", reason: "bot" });
  });

  it("reads the next page from a Link header, only on its own API host", () => {
    expect(nextLink('<https://api.github.com/repos/a/b/hooks?page=2>; rel="next", <https://api.github.com/x?page=9>; rel="last"')).toContain("page=2");
    expect(nextLink('<https://evil.example.com/x?page=2>; rel="next"')).toBeNull();
    expect(nextLink('<https://api.github.com/x?page=1>; rel="prev"')).toBeNull();
    expect(nextLink(null)).toBeNull();
    expect(safeGithubUrl("http://api.github.com/x")).toBeNull();
  });
});

describe("copying a repository for a deep review", () => {
  const env = process.env;
  it("uses each host's own address and git sign-in, and nothing without a token", () => {
    process.env = { ...env, BITBUCKET_TOKEN: "bb", GITHUB_TOKEN: "gh" };
    expect(bitbucket.gitAccess({ host: "bitbucket", owner: "acme", repo: "web" })).toEqual({ url: "https://bitbucket.org/acme/web.git", username: "x-token-auth", password: "bb" });
    expect(github.gitAccess({ host: "github", owner: "acme", repo: "api" })).toEqual({ url: "https://github.com/acme/api.git", username: "x-access-token", password: "gh" });
    expect(github.gitAccess({ host: "github", owner: "acme/../x", repo: "api" })).toBeNull();
    process.env = { ...env, BITBUCKET_TOKEN: "", GITHUB_TOKEN: "" };
    expect(bitbucket.gitAccess({ host: "bitbucket", owner: "acme", repo: "web" })).toBeNull();
    expect(github.gitAccess({ host: "github", owner: "acme", repo: "api" })).toBeNull();
    process.env = env;
  });
});
