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
 * Bitbucket Cloud. Fixed API host, a bearer token from BITBUCKET_TOKEN, and
 * errors that carry a status and a short message, never the token or a body.
 *
 * Token: a workspace or repository access token with Repositories: Read,
 * Pull requests: Write and Webhooks: Read and write. Add Repositories: Admin
 * if you want the "can this person write?" check to be enforced.
 */
const API = "https://api.bitbucket.org/2.0";
const HOOK_DESCRIPTION = "ai-code-review:v1";
const HOOK_EVENTS = ["pullrequest:comment_created"];

/** Only ever follow a link that stays on Bitbucket's own API. */
export function safeBitbucketUrl(next: unknown): string | null {
  if (typeof next !== "string") return null;
  try {
    const u = new URL(next);
    return u.protocol === "https:" && u.hostname === "api.bitbucket.org" ? u.toString() : null;
  } catch {
    return null;
  }
}

const token = () => {
  const t = process.env.BITBUCKET_TOKEN;
  if (!t) throw new HostNotConfigured("Bitbucket", "BITBUCKET_TOKEN");
  return t;
};

const repoPath = (r: RepoRef) => `${API}/repositories/${encodeURIComponent(r.owner)}/${encodeURIComponent(r.repo)}`;
const prPath = (r: PullRef) => `${repoPath(r)}/pullrequests/${r.number}`;

const hint = (status: number) =>
  status === 401 ? "Bitbucket rejected the access token."
  : status === 403 ? "The Bitbucket token is missing a permission for that."
  : status === 404 ? "Bitbucket can't find that, or the token can't see it."
  : `Bitbucket answered ${status}.`;

async function call(url: string, init: RequestInit = {}): Promise<Response> {
  const r = await fetch(url, {
    ...init,
    headers: { Authorization: `Bearer ${token()}`, Accept: "application/json", ...(init.headers ?? {}) },
    cache: "no-store",
    redirect: "error",
  });
  if (!r.ok) throw new HostError(r.status, hint(r.status));
  return r;
}

/** A GET that may be redirected, followed by hand and only within Bitbucket's API. */
async function callFollowing(url: string, accept: string): Promise<Response> {
  let next = url;
  for (let hop = 0; hop < 4; hop += 1) {
    const r = await fetch(next, { headers: { Authorization: `Bearer ${token()}`, Accept: accept }, cache: "no-store", redirect: "manual" });
    if (r.status >= 300 && r.status < 400) {
      const to = safeBitbucketUrl(new URL(r.headers.get("location") ?? "", next).toString());
      if (!to) throw new HostError(502, "Bitbucket redirected somewhere unexpected.");
      next = to;
      continue;
    }
    if (!r.ok) throw new HostError(r.status, hint(r.status));
    return r;
  }
  throw new HostError(502, "Bitbucket redirected too many times.");
}

const jsonBody = (body: unknown): RequestInit => ({ headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

interface Hook {
  uuid: string;
  description: string;
  url: string;
  active: boolean;
}

async function listHooks(ref: RepoRef): Promise<Hook[]> {
  const out: Hook[] = [];
  let url: string | null = `${repoPath(ref)}/hooks?pagelen=50`;
  for (let page = 0; url && page < 10; page += 1) {
    const d = (await (await call(url)).json()) as { values?: Partial<Hook>[]; next?: unknown };
    for (const h of d.values ?? []) out.push({ uuid: str(h.uuid), description: str(h.description), url: str(h.url), active: h.active !== false });
    url = safeBitbucketUrl(d.next);
  }
  return out;
}

const mine = (h: Hook) => h.description === HOOK_DESCRIPTION;

export function readBitbucketEvent(headers: Headers, payload: unknown): EventResult {
  if (headers.get("x-event-key") !== "pullrequest:comment_created") return { kind: "ignore", reason: "event" };
  const p = payload as {
    repository?: { full_name?: unknown };
    pullrequest?: { id?: unknown };
    comment?: { content?: { raw?: unknown }; user?: { account_id?: unknown; display_name?: unknown } };
    actor?: { account_id?: unknown; display_name?: unknown };
  };
  const [owner, repo, extra] = str(p?.repository?.full_name).split("/");
  const number = Number(p?.pullrequest?.id);
  if (!owner || !repo || extra !== undefined || !Number.isSafeInteger(number) || number <= 0) return { kind: "ignore", reason: "shape" };
  const user = p.comment?.user ?? p.actor ?? {};
  return {
    kind: "comment",
    event: {
      ref: { host: "bitbucket", owner, repo, number },
      text: str(p.comment?.content?.raw),
      actorId: str(user.account_id),
      actorName: str(user.display_name) || "someone",
    },
  };
}

export const bitbucket: CodeHost = {
  id: "bitbucket",
  label: "Bitbucket",
  configured: () => !!process.env.BITBUCKET_TOKEN,
  // Bitbucket shows HTML comments as text, so the bot's tag is a short visible code span.
  hidesHtmlComments: false,
  signatureHeader: "x-hub-signature",
  readEvent: readBitbucketEvent,

  async getRepo(ref) {
    const d = (await (await call(`${repoPath(ref)}?fields=full_name,links.html.href`)).json()) as { full_name?: string; links?: { html?: { href?: string } } };
    return { name: d.full_name ?? `${ref.owner}/${ref.repo}`, url: d.links?.html?.href ?? "" };
  },

  async getPullRequest(ref): Promise<PullRequest> {
    const d = (await (await call(prPath(ref))).json()) as {
      title?: string; description?: string; state?: string;
      author?: { display_name?: string };
      links?: { html?: { href?: string } };
      source?: { commit?: { hash?: string }; branch?: { name?: string } };
      destination?: { branch?: { name?: string } };
    };
    const head = d.source?.commit?.hash ?? "";
    if (!head) throw new HostError(502, "Bitbucket did not say which commit this pull request is at.");
    return {
      title: d.title ?? "",
      description: d.description ?? "",
      state: d.state ?? "",
      author: d.author?.display_name ?? "",
      url: d.links?.html?.href ?? "",
      head,
      sourceBranch: d.source?.branch?.name ?? "",
      destinationBranch: d.destination?.branch?.name ?? "",
    };
  },

  async getDiff(ref) {
    return (await callFollowing(`${prPath(ref)}/diff`, "text/plain")).text();
  },

  async getFileAt(ref, commit, path) {
    try {
      const encoded = path.split("/").map(encodeURIComponent).join("/");
      const r = await callFollowing(`${repoPath(ref)}/src/${encodeURIComponent(commit)}/${encoded}`, "text/plain");
      if (Number(r.headers.get("content-length") ?? "0") > 200_000) return null;
      const text = await r.text();
      return text.length > 200_000 || text.includes("\u0000") ? null : text;
    } catch {
      return null;
    }
  },

  async listFiles(ref, commit, dir, depth) {
    const encoded = dir.split("/").filter(Boolean).map(encodeURIComponent).join("/");
    let url: string | null =
      `${repoPath(ref)}/src/${encodeURIComponent(commit)}/${encoded}${encoded ? "/" : ""}?max_depth=${depth}&pagelen=100&fields=values.path,values.type,values.size,next`;
    const files: { path: string; size: number }[] = [];
    for (let page = 0; url && page < 12; page += 1) {
      const d = (await (await call(url)).json()) as { values?: { path?: string; type?: string; size?: number }[]; next?: unknown };
      for (const v of d.values ?? []) {
        if (v.type === "commit_file" && typeof v.path === "string") files.push({ path: v.path, size: Number(v.size) || 0 });
      }
      url = safeBitbucketUrl(d.next);
    }
    return { files, truncated: url !== null };
  },

  gitAccess(ref) {
    const password = process.env.BITBUCKET_TOKEN;
    if (!password || !/^[\w.-]+$/.test(ref.owner) || !/^[\w.-]+$/.test(ref.repo)) return null;
    // An access token signs in to git as this fixed user name.
    return { url: `https://bitbucket.org/${ref.owner}/${ref.repo}.git`, username: "x-token-auth", password };
  },

  async listComments(ref) {
    const out: HostComment[] = [];
    let url: string | null = `${prPath(ref)}/comments?pagelen=100`;
    for (let page = 0; url && page < 30; page += 1) {
      const d = (await (await call(url)).json()) as {
        values?: { id?: number; content?: { raw?: string }; parent?: { id?: number }; inline?: { path?: string; to?: number | null; from?: number | null } | null; deleted?: boolean }[];
        next?: unknown;
      };
      for (const c of d.values ?? []) {
        if (c.deleted === true) continue;
        out.push({ id: String(c.id), body: c.content?.raw ?? "", parentId: c.parent?.id !== undefined ? String(c.parent.id) : null, path: c.inline?.path ?? "", line: c.inline?.to ?? c.inline?.from ?? null });
      }
      url = safeBitbucketUrl(d.next);
    }
    return out;
  },

  async createSummary(ref, body) {
    const r = await call(`${prPath(ref)}/comments`, { method: "POST", ...jsonBody({ content: { raw: body } }) });
    return String(((await r.json()) as { id?: number }).id);
  },

  async updateSummary(ref, id, body) {
    await call(`${prPath(ref)}/comments/${encodeURIComponent(id)}`, { method: "PUT", ...jsonBody({ content: { raw: body } }) });
  },

  async createInline(ref, body, target: InlineTarget) {
    const inline = target.side === "new" ? { path: target.path, to: target.line } : { path: target.path, from: target.line };
    const r = await call(`${prPath(ref)}/comments`, { method: "POST", ...jsonBody({ content: { raw: body }, inline }) });
    return String(((await r.json()) as { id?: number }).id);
  },

  async deleteInline(ref, id) {
    await call(`${prPath(ref)}/comments/${encodeURIComponent(id)}`, { method: "DELETE" });
  },

  async canWrite(ref, actorId) {
    if (!/^[A-Za-z0-9:_-]{1,128}$/.test(actorId)) return false;
    const q = encodeURIComponent(`user.account_id="${actorId}"`);
    const url = `${API}/workspaces/${encodeURIComponent(ref.owner)}/permissions/repositories/${encodeURIComponent(ref.repo)}?q=${q}&pagelen=5`;
    try {
      const d = (await (await call(url)).json()) as { values?: { permission?: string }[] };
      return (d.values ?? []).some((v) => v.permission === "write" || v.permission === "admin");
    } catch (err) {
      // That endpoint needs the admin permission. Without it the answer is "can't tell".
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
    // A stale hook (old address, or switched off by hand) is replaced, not kept beside the new one.
    for (const h of hooks) await call(`${repoPath(ref)}/hooks/${encodeURIComponent(h.uuid)}`, { method: "DELETE" });
    await call(`${repoPath(ref)}/hooks`, {
      method: "POST",
      ...jsonBody({ description: HOOK_DESCRIPTION, url: target.url, active: true, secret: target.secret, events: HOOK_EVENTS }),
    });
  },

  async disable(ref) {
    // Only this app's hook. Hooks other people or tools added are never touched.
    for (const h of (await listHooks(ref)).filter(mine)) await call(`${repoPath(ref)}/hooks/${encodeURIComponent(h.uuid)}`, { method: "DELETE" });
  },
};
