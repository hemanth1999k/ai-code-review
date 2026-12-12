import {
  HostError,
  HostNotConfigured,
  str,
  type CodeHost,
  type EventResult,
  type HostComment,
  type InlineTarget,
  type PullRef,
  type PullRequest,
  type RepoRef,
  type WebhookTarget,
} from "./types";

/**
 * GitHub (github.com). Fixed API host and a bearer token from GITHUB_TOKEN.
 *
 * Token: a fine-grained personal access token, or a GitHub App installation
 * token, with these repository permissions: Contents: Read, Pull requests:
 * Read and write, Issues: Read and write, Webhooks: Read and write, and
 * Metadata: Read. Comments are posted as whoever owns the token, so a
 * dedicated bot account keeps them apart from a person's own.
 *
 * GitHub has two kinds of pull request comment and this adapter uses both:
 * the summary is an issue comment, and each finding is a review comment on a
 * line. Their ids come from different sequences, so ids are prefixed here:
 * "i:" for issue comments, "r:" for review comments.
 */
const API = "https://api.github.com";
const HOOK_PATH = "/api/webhooks/github";

/** Only ever follow a link that stays on GitHub's own API. */
export function safeGithubUrl(next: unknown): string | null {
  if (typeof next !== "string") return null;
  try {
    const u = new URL(next);
    return u.protocol === "https:" && u.hostname === "api.github.com" ? u.toString() : null;
  } catch {
    return null;
  }
}

/** The rel="next" address from a Link header, if it stays on GitHub's API. */
export function nextLink(header: string | null): string | null {
  if (!header) return null;
  for (const part of header.split(",")) {
    const m = /<([^>]+)>\s*;\s*rel="next"/.exec(part);
    if (m) return safeGithubUrl(m[1]);
  }
  return null;
}

const token = () => {
  const t = process.env.GITHUB_TOKEN;
  if (!t) throw new HostNotConfigured("GitHub", "GITHUB_TOKEN");
  return t;
};

const repoPath = (r: RepoRef) => `${API}/repos/${encodeURIComponent(r.owner)}/${encodeURIComponent(r.repo)}`;

const hint = (status: number) =>
  status === 401 ? "GitHub rejected the access token."
  : status === 403 ? "The GitHub token is missing a permission for that, or is rate limited."
  : status === 404 ? "GitHub can't find that, or the token can't see it."
  : status === 406 ? "This pull request's diff is too large for GitHub to return."
  : status === 422 ? "GitHub refused that request."
  : `GitHub answered ${status}.`;

async function gh(url: string, init: RequestInit = {}, accept = "application/vnd.github+json"): Promise<Response> {
  const r = await fetch(url, {
    ...init,
    headers: {
      Authorization: `Bearer ${token()}`,
      Accept: accept,
      "X-GitHub-Api-Version": "2022-11-28",
      "User-Agent": "ai-code-review",
      ...(init.headers ?? {}),
    },
    cache: "no-store",
    redirect: "error",
  });
  if (!r.ok) throw new HostError(r.status, hint(r.status));
  return r;
}

const jsonBody = (body: unknown): RequestInit => ({ headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

async function paged<T>(first: string): Promise<T[]> {
  const out: T[] = [];
  let url: string | null = first;
  for (let page = 0; url && page < 30; page += 1) {
    const r = await gh(url);
    out.push(...((await r.json()) as T[]));
    url = nextLink(r.headers.get("link"));
  }
  return out;
}

/** "i:123" -> ["i", "123"]. Anything else is refused, so an id can never become a path. */
function split(id: string): [string, string] {
  const m = /^([ir]):(\d+)$/.exec(id);
  if (!m) throw new HostError(400, "That is not one of this reviewer's comments.");
  return [m[1], m[2]];
}

interface Hook {
  id: number;
  active: boolean;
  url: string;
}

async function listHooks(ref: RepoRef): Promise<Hook[]> {
  const raw = await paged<{ id?: number; active?: boolean; config?: { url?: string } }>(`${repoPath(ref)}/hooks?per_page=100`);
  return raw.map((h) => ({ id: Number(h.id), active: h.active !== false, url: str(h.config?.url) }));
}

/** GitHub hooks have no description field, so this app's hook is recognised by where it points. */
const mine = (h: Hook) => {
  try {
    return new URL(h.url).pathname === HOOK_PATH;
  } catch {
    return false;
  }
};

export function readGithubEvent(headers: Headers, payload: unknown): EventResult {
  const kind = headers.get("x-github-event");
  if (kind !== "issue_comment") return { kind: "ignore", reason: kind === "ping" ? "ping" : "event" };
  const p = payload as {
    action?: unknown;
    repository?: { full_name?: unknown };
    issue?: { number?: unknown; pull_request?: unknown };
    comment?: { body?: unknown; user?: { login?: unknown; type?: unknown } };
  };
  if (p?.action !== "created") return { kind: "ignore", reason: "action" };
  // Issues and pull requests share this event. Only pull requests are reviewed.
  if (!p.issue?.pull_request) return { kind: "ignore", reason: "not a pull request" };
  if (str(p.comment?.user?.type) === "Bot") return { kind: "ignore", reason: "bot" };
  const [owner, repo, extra] = str(p.repository?.full_name).split("/");
  const number = Number(p.issue?.number);
  if (!owner || !repo || extra !== undefined || !Number.isSafeInteger(number) || number <= 0) return { kind: "ignore", reason: "shape" };
  const login = str(p.comment?.user?.login);
  return {
    kind: "comment",
    event: { ref: { host: "github", owner, repo, number }, text: str(p.comment?.body), actorId: login, actorName: login || "someone" },
  };
}

export const github: CodeHost = {
  id: "github",
  label: "GitHub",
  configured: () => !!process.env.GITHUB_TOKEN,
  // GitHub hides HTML comments, so the bot's tag is invisible to readers.
  hidesHtmlComments: true,
  signatureHeader: "x-hub-signature-256",
  readEvent: readGithubEvent,

  async getRepo(ref) {
    const d = (await (await gh(repoPath(ref))).json()) as { full_name?: string; html_url?: string };
    return { name: d.full_name ?? `${ref.owner}/${ref.repo}`, url: d.html_url ?? "" };
  },

  async getPullRequest(ref: PullRef): Promise<PullRequest> {
    const d = (await (await gh(`${repoPath(ref)}/pulls/${ref.number}`)).json()) as {
      title?: string; body?: string | null; state?: string; html_url?: string;
      user?: { login?: string };
      head?: { sha?: string; ref?: string };
      base?: { ref?: string };
    };
    const head = d.head?.sha ?? "";
    if (!head) throw new HostError(502, "GitHub did not say which commit this pull request is at.");
    return {
      title: d.title ?? "",
      description: d.body ?? "",
      state: d.state ?? "",
      author: d.user?.login ?? "",
      url: d.html_url ?? "",
      head,
      sourceBranch: d.head?.ref ?? "",
      destinationBranch: d.base?.ref ?? "",
    };
  },

  async getDiff(ref) {
    return (await gh(`${repoPath(ref)}/pulls/${ref.number}`, {}, "application/vnd.github.diff")).text();
  },

  async getFileAt(ref, commit, path) {
    try {
      const encoded = path.split("/").map(encodeURIComponent).join("/");
      const r = await gh(`${repoPath(ref)}/contents/${encoded}?ref=${encodeURIComponent(commit)}`, {}, "application/vnd.github.raw+json");
      if (Number(r.headers.get("content-length") ?? "0") > 200_000) return null;
      const text = await r.text();
      return text.length > 200_000 || text.includes("\u0000") ? null : text;
    } catch {
      return null;
    }
  },

  async listFiles(ref, commit, dir) {
    // One call returns the whole tree; GitHub says so when it had to cut it short.
    const d = (await (await gh(`${repoPath(ref)}/git/trees/${encodeURIComponent(commit)}?recursive=1`)).json()) as {
      tree?: { path?: string; type?: string; size?: number }[];
      truncated?: boolean;
    };
    const prefix = dir ? `${dir}/` : "";
    const files = (d.tree ?? [])
      .filter((t) => t.type === "blob" && typeof t.path === "string" && t.path.startsWith(prefix))
      .map((t) => ({ path: t.path as string, size: Number(t.size) || 0 }));
    return { files, truncated: d.truncated === true };
  },

  gitAccess(ref) {
    const password = process.env.GITHUB_TOKEN;
    if (!password || !/^[\w.-]+$/.test(ref.owner) || !/^[\w.-]+$/.test(ref.repo)) return null;
    // Personal access tokens and app tokens both sign in to git under this user name.
    return { url: `https://github.com/${ref.owner}/${ref.repo}.git`, username: "x-access-token", password };
  },

  async listComments(ref) {
    const [issue, review] = await Promise.all([
      paged<{ id?: number; body?: string | null }>(`${repoPath(ref)}/issues/${ref.number}/comments?per_page=100`),
      paged<{ id?: number; body?: string | null; in_reply_to_id?: number; path?: string; line?: number | null; original_line?: number | null }>(`${repoPath(ref)}/pulls/${ref.number}/comments?per_page=100`),
    ]);
    const out: HostComment[] = issue.map((c) => ({ id: `i:${c.id}`, body: c.body ?? "", parentId: null, path: "", line: null }));
    for (const c of review) out.push({ id: `r:${c.id}`, body: c.body ?? "", parentId: c.in_reply_to_id ? `r:${c.in_reply_to_id}` : null, path: c.path ?? "", line: c.line ?? c.original_line ?? null });
    return out;
  },

  async createSummary(ref, body) {
    const r = await gh(`${repoPath(ref)}/issues/${ref.number}/comments`, { method: "POST", ...jsonBody({ body }) });
    return `i:${((await r.json()) as { id?: number }).id}`;
  },

  async updateSummary(ref, id, body) {
    const [kind, n] = split(id);
    if (kind !== "i") throw new HostError(400, "The summary must be an issue comment.");
    await gh(`${repoPath(ref)}/issues/comments/${n}`, { method: "PATCH", ...jsonBody({ body }) });
  },

  async createInline(ref, body, target: InlineTarget, commit) {
    const r = await gh(`${repoPath(ref)}/pulls/${ref.number}/comments`, {
      method: "POST",
      ...jsonBody({ body, commit_id: commit, path: target.path, line: target.line, side: target.side === "new" ? "RIGHT" : "LEFT" }),
    });
    return `r:${((await r.json()) as { id?: number }).id}`;
  },

  async deleteInline(ref, id) {
    const [kind, n] = split(id);
    await gh(`${repoPath(ref)}/${kind === "r" ? "pulls" : "issues"}/comments/${n}`, { method: "DELETE" });
  },

  async canWrite(ref, actorId) {
    if (!/^[A-Za-z0-9-]{1,39}(\[bot\])?$/.test(actorId)) return false;
    try {
      const d = (await (await gh(`${repoPath(ref)}/collaborators/${encodeURIComponent(actorId)}/permission`)).json()) as { permission?: string };
      return d.permission === "admin" || d.permission === "write";
    } catch (err) {
      if (err instanceof HostError && err.status === 404) return false;
      if (err instanceof HostError && (err.status === 403 || err.status === 401)) return null;
      throw err;
    }
  },

  async isEnabled(ref) {
    return (await listHooks(ref)).some((h) => mine(h) && h.active);
  },

  async enable(ref, target: WebhookTarget) {
    const hooks = (await listHooks(ref)).filter(mine);
    if (hooks.some((h) => h.active && h.url === target.url)) return;
    for (const h of hooks) await gh(`${repoPath(ref)}/hooks/${h.id}`, { method: "DELETE" });
    await gh(`${repoPath(ref)}/hooks`, {
      method: "POST",
      ...jsonBody({ name: "web", active: true, events: ["issue_comment"], config: { url: target.url, content_type: "json", secret: target.secret, insecure_ssl: "0" } }),
    });
  },

  async disable(ref) {
    for (const h of (await listHooks(ref)).filter(mine)) await gh(`${repoPath(ref)}/hooks/${h.id}`, { method: "DELETE" });
  },
};
