import { isHostId, type HostId, type RepoRef, type WebhookTarget } from "./hosts/types";

/**
 * Settings, all from the environment and all server-side.
 *
 * REVIEW_REPOS      the repositories that may be reviewed, comma-separated, each
 *                   as host:owner/repo. Nothing outside this list can be touched.
 *                     bitbucket:acme/web,github:acme/api
 * WEBHOOK_BASE_URL  this deployment's public https origin. Code hosts are told
 *                   to call <origin>/api/webhooks/<host>.
 * WEBHOOK_SECRET    shared secret that signs those calls.
 * REVIEW_COMMAND    what people type in a pull request comment. Default /ai-review.
 *
 * There is no database. A repository is "on" when it carries this app's
 * webhook, and the code host holds that fact.
 */
const NAME = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

export const repoKey = (r: RepoRef) => `${r.host}:${r.owner}/${r.repo}`.toLowerCase();

export function parseRepos(value: string | undefined): RepoRef[] {
  const seen = new Set<string>();
  const out: RepoRef[] = [];
  for (const raw of (value ?? "").split(",")) {
    const entry = raw.trim();
    const colon = entry.indexOf(":");
    if (colon === -1) continue;
    const host = entry.slice(0, colon).toLowerCase();
    const [owner, repo, extra] = entry.slice(colon + 1).split("/");
    if (!isHostId(host) || !owner || !repo || extra !== undefined) continue;
    if (!NAME.test(owner) || !NAME.test(repo)) continue;
    const ref = { host, owner, repo };
    if (seen.has(repoKey(ref))) continue;
    seen.add(repoKey(ref));
    out.push(ref);
  }
  return out;
}

export const allowedRepos = () => parseRepos(process.env.REVIEW_REPOS);
export const isAllowedRepo = (ref: RepoRef, list = allowedRepos()) => list.some((r) => repoKey(r) === repoKey(ref));

/** Where a code host should send its webhook, or null until the origin and secret are both set. */
export function webhookTarget(host: HostId, env: Record<string, string | undefined> = process.env): WebhookTarget | null {
  const base = (env.WEBHOOK_BASE_URL ?? "").trim().replace(/\/+$/, "");
  const secret = (env.WEBHOOK_SECRET ?? "").trim();
  if (!base || !secret) return null;
  try {
    const u = new URL(base);
    // The code host has to reach it from the internet, over TLS.
    if (u.protocol !== "https:" || u.hostname === "localhost" || u.hostname === "127.0.0.1" || u.pathname !== "/") return null;
  } catch {
    return null;
  }
  return { url: `${base}/api/webhooks/${host}`, secret };
}
