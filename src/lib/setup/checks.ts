import type { RepoRef } from "../hosts/types";

/**
 * Live checks the guided setup runs before anything is saved: does this token
 * open these repositories, does this key answer. Each talks to one fixed host
 * over https with a short timeout, and the token or key is used for that one
 * call and never logged or stored here.
 */
export interface RepoCheck {
  owner: string;
  repo: string;
  ok: boolean;
  name: string;
  /** Can the token read pull requests and manage webhooks here? null when the host would not say. */
  canHook: boolean | null;
  canWrite: boolean | null;
  message: string;
}

export interface HostCheck {
  ok: boolean;
  identity: string | null;
  message: string;
  repos: RepoCheck[];
}

export interface ModelCheck {
  ok: boolean;
  message: string;
  /** Model ids the key can see, when the provider lists them. */
  models: string[];
  /** Whether the model the person chose is in that list; null when the list is not authoritative. */
  hasModel: boolean | null;
}

const TIMEOUT_MS = 12_000;

async function get(url: string, headers: Record<string, string>): Promise<{ status: number; body: unknown }> {
  const r = await fetch(url, { headers, cache: "no-store", redirect: "error", signal: AbortSignal.timeout(TIMEOUT_MS) });
  let body: unknown = null;
  try {
    body = await r.json();
  } catch {
    body = null;
  }
  return { status: r.status, body };
}

const unreachable = (who: string) => `Could not reach ${who}. Check the network and try again.`;

export async function checkGithub(token: string, repos: RepoRef[]): Promise<HostCheck> {
  const headers = { Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28", "User-Agent": "ai-code-review" };
  let identity: string | null = null;
  try {
    const me = await get("https://api.github.com/user", headers);
    if (me.status === 401) return { ok: false, identity: null, message: "GitHub rejected this token.", repos: [] };
    if (me.status >= 400) return { ok: false, identity: null, message: `GitHub answered ${me.status} for this token.`, repos: [] };
    identity = String((me.body as { login?: string })?.login ?? "") || null;
  } catch {
    return { ok: false, identity: null, message: unreachable("GitHub"), repos: [] };
  }
  const out: RepoCheck[] = [];
  for (const r of repos.filter((x) => x.host === "github")) {
    const base = `https://api.github.com/repos/${encodeURIComponent(r.owner)}/${encodeURIComponent(r.repo)}`;
    try {
      const info = await get(base, headers);
      if (info.status === 404) { out.push({ owner: r.owner, repo: r.repo, ok: false, name: `${r.owner}/${r.repo}`, canHook: null, canWrite: null, message: "Not found, or the token was not granted this repository." }); continue; }
      if (info.status >= 400) { out.push({ owner: r.owner, repo: r.repo, ok: false, name: `${r.owner}/${r.repo}`, canHook: null, canWrite: null, message: `GitHub answered ${info.status}.` }); continue; }
      const d = info.body as { full_name?: string; permissions?: { push?: boolean; admin?: boolean } };
      const canWrite = d.permissions ? !!(d.permissions.push || d.permissions.admin) : null;
      const hooks = await get(`${base}/hooks?per_page=1`, headers);
      const canHook = hooks.status === 200 ? true : hooks.status === 403 || hooks.status === 404 ? false : null;
      out.push({
        owner: r.owner, repo: r.repo, ok: true, name: d.full_name ?? `${r.owner}/${r.repo}`, canHook, canWrite,
        message: canHook === false ? "Readable, but the token cannot manage webhooks here. Add Webhooks: Read and write to use the comment trigger." : canWrite === false ? "Readable, but the token cannot write. Add Pull requests and Issues: Read and write." : "Ready.",
      });
    } catch {
      out.push({ owner: r.owner, repo: r.repo, ok: false, name: `${r.owner}/${r.repo}`, canHook: null, canWrite: null, message: unreachable("GitHub") });
    }
  }
  const bad = out.filter((x) => !x.ok).length;
  return { ok: bad === 0, identity, message: identity ? `Token works, signed in as ${identity}.${bad ? ` ${bad} repositor${bad === 1 ? "y" : "ies"} not reachable.` : ""}` : "Token works.", repos: out };
}

export async function checkBitbucket(token: string, repos: RepoRef[]): Promise<HostCheck> {
  const headers = { Authorization: `Bearer ${token}`, Accept: "application/json", "User-Agent": "ai-code-review" };
  const list = repos.filter((x) => x.host === "bitbucket");
  if (list.length === 0) {
    // Workspace and repository tokens cannot always call /user, so with no repository to try there is little to check.
    try {
      const me = await get("https://api.bitbucket.org/2.0/user", headers);
      if (me.status === 401) return { ok: false, identity: null, message: "Bitbucket rejected this token.", repos: [] };
      return { ok: true, identity: String((me.body as { display_name?: string })?.display_name ?? "") || null, message: "Token accepted. Add a repository to check access.", repos: [] };
    } catch {
      return { ok: false, identity: null, message: unreachable("Bitbucket"), repos: [] };
    }
  }
  const out: RepoCheck[] = [];
  for (const r of list) {
    const base = `https://api.bitbucket.org/2.0/repositories/${encodeURIComponent(r.owner)}/${encodeURIComponent(r.repo)}`;
    try {
      const info = await get(base, headers);
      if (info.status === 401) return { ok: false, identity: null, message: "Bitbucket rejected this token.", repos: [] };
      if (info.status === 404 || info.status === 403) { out.push({ owner: r.owner, repo: r.repo, ok: false, name: `${r.owner}/${r.repo}`, canHook: null, canWrite: null, message: "Not found, or the token cannot see this repository." }); continue; }
      if (info.status >= 400) { out.push({ owner: r.owner, repo: r.repo, ok: false, name: `${r.owner}/${r.repo}`, canHook: null, canWrite: null, message: `Bitbucket answered ${info.status}.` }); continue; }
      const d = info.body as { full_name?: string };
      const hooks = await get(`${base}/hooks?pagelen=1`, headers);
      const canHook = hooks.status === 200 ? true : hooks.status === 403 || hooks.status === 401 ? false : null;
      out.push({ owner: r.owner, repo: r.repo, ok: true, name: d.full_name ?? `${r.owner}/${r.repo}`, canHook, canWrite: null, message: canHook === false ? "Readable, but the token cannot manage webhooks. Add Webhooks: Read and write for the comment trigger." : "Ready." });
    } catch {
      out.push({ owner: r.owner, repo: r.repo, ok: false, name: `${r.owner}/${r.repo}`, canHook: null, canWrite: null, message: unreachable("Bitbucket") });
    }
  }
  const bad = out.filter((x) => !x.ok).length;
  return { ok: bad === 0, identity: null, message: bad ? `${bad} repositor${bad === 1 ? "y" : "ies"} not reachable with this token.` : "Token works for every listed repository.", repos: out };
}

export async function checkAnthropic(key: string, model: string): Promise<ModelCheck> {
  try {
    const r = await get("https://api.anthropic.com/v1/models?limit=100", { "x-api-key": key, "anthropic-version": "2023-06-01", Accept: "application/json" });
    if (r.status === 401) return { ok: false, message: "Anthropic rejected this key.", models: [], hasModel: null };
    if (r.status >= 400) return { ok: false, message: `Anthropic answered ${r.status}.`, models: [], hasModel: null };
    const models = ((r.body as { data?: { id?: string }[] })?.data ?? []).map((m) => String(m.id ?? "")).filter(Boolean);
    const hasModel = models.length ? models.some((id) => id === model || id.startsWith(`${model}-`)) : null;
    return { ok: true, message: hasModel === false ? `Key works, but it does not list ${model}. Pick a model from the list.` : "Key works.", models, hasModel };
  } catch {
    return { ok: false, message: unreachable("Anthropic"), models: [], hasModel: null };
  }
}

export async function checkOpenai(key: string, model: string): Promise<ModelCheck> {
  try {
    const r = await get("https://api.openai.com/v1/models", { Authorization: `Bearer ${key}`, Accept: "application/json" });
    if (r.status === 401) return { ok: false, message: "OpenAI rejected this key.", models: [], hasModel: null };
    if (r.status >= 400) return { ok: false, message: `OpenAI answered ${r.status}.`, models: [], hasModel: null };
    const models = ((r.body as { data?: { id?: string }[] })?.data ?? []).map((m) => String(m.id ?? "")).filter(Boolean);
    const hasModel = models.length ? models.some((id) => id === model || id.startsWith(`${model}-`)) : null;
    return { ok: true, message: hasModel === false ? `Key works, but it does not list ${model}. Check the model id.` : "Key works.", models, hasModel };
  } catch {
    return { ok: false, message: unreachable("OpenAI"), models: [], hasModel: null };
  }
}

export async function checkGemini(key: string, model: string): Promise<ModelCheck> {
  try {
    // The key goes in a header, never in the address.
    const r = await get("https://generativelanguage.googleapis.com/v1beta/models?pageSize=200", { "x-goog-api-key": key, Accept: "application/json" });
    if (r.status === 400 || r.status === 401 || r.status === 403) return { ok: false, message: "Google rejected this key.", models: [], hasModel: null };
    if (r.status >= 400) return { ok: false, message: `Google answered ${r.status}.`, models: [], hasModel: null };
    const models = ((r.body as { models?: { name?: string }[] })?.models ?? []).map((m) => String(m.name ?? "").replace(/^models\//, "")).filter(Boolean);
    const hasModel = models.length ? models.some((id) => id === model || id.startsWith(`${model}-`)) : null;
    return { ok: true, message: hasModel === false ? `Key works, but it does not list ${model}. Check the model id.` : "Key works.", models, hasModel };
  } catch {
    return { ok: false, message: unreachable("Google"), models: [], hasModel: null };
  }
}

/** An OpenAI-compatible endpoint: lists its models when it can. The address is the admin's own choice. */
export async function checkCompat(baseUrl: string, key: string | undefined, model: string): Promise<ModelCheck> {
  let url: URL;
  try {
    url = new URL(baseUrl);
    if (url.protocol !== "https:" && url.protocol !== "http:") throw new Error();
  } catch {
    return { ok: false, message: "The base URL is not a valid http(s) address.", models: [], hasModel: null };
  }
  try {
    const r = await get(`${url.origin}${url.pathname.replace(/\/+$/, "")}/models`, { ...(key ? { Authorization: `Bearer ${key}` } : {}), Accept: "application/json" });
    if (r.status === 401 || r.status === 403) return { ok: false, message: "The endpoint rejected this key.", models: [], hasModel: null };
    if (r.status >= 400) return { ok: false, message: `The endpoint answered ${r.status} for /models. It may still work for chat; try a preview review.`, models: [], hasModel: null };
    const models = ((r.body as { data?: { id?: string }[] })?.data ?? []).map((m) => String(m.id ?? "")).filter(Boolean);
    const hasModel = models.length ? models.includes(model) : null;
    return { ok: true, message: hasModel === false ? `Endpoint works, but it does not list ${model}.` : "Endpoint works.", models, hasModel };
  } catch {
    return { ok: false, message: unreachable("the endpoint"), models: [], hasModel: null };
  }
}
