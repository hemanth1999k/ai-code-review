import { z } from "zod";

import { allowedRepos, isAllowedRepo, webhookTarget } from "@/lib/config";
import { hostFor, HostError, HostNotConfigured, type RepoRef } from "@/lib/hosts";
import { getSession } from "@/lib/session";

/**
 * The repository switches. Admins only: the session decides, never the body.
 *
 * GET  lists the repositories in REVIEW_REPOS and whether each is switched on.
 * POST { host, owner, repo, on } installs or removes this app's webhook on one.
 */
const json = (body: unknown, status = 200) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

async function admin(): Promise<{ name: string } | Response> {
  const session = await getSession();
  if (!session) return json({ error: "You're signed out. Reload to sign in." }, 401);
  // Same answer for a reviewer as for a path that does not exist.
  if (session.role !== "admin") return json({ error: "Not found." }, 404);
  return { name: session.name };
}

const explain = (err: unknown) =>
  err instanceof HostError || err instanceof HostNotConfigured ? err.message : "Could not read this repository.";

async function status(ref: RepoRef) {
  const host = hostFor(ref.host);
  const base = { ...ref, hostLabel: host.label, canSwitchOn: webhookTarget(ref.host) !== null };
  try {
    const [info, on] = await Promise.all([host.getRepo(ref), host.isEnabled(ref)]);
    return { ...base, name: info.name, url: info.url, on, error: null as string | null };
  } catch (err) {
    return { ...base, name: `${ref.owner}/${ref.repo}`, url: "", on: false, error: explain(err) };
  }
}

export async function GET() {
  const who = await admin();
  if (who instanceof Response) return who;
  return json({ repos: await Promise.all(allowedRepos().map(status)) });
}

const Body = z.object({ host: z.enum(["bitbucket", "github"]), owner: z.string().min(1).max(100), repo: z.string().min(1).max(100), on: z.boolean() });

export async function POST(req: Request) {
  const who = await admin();
  if (who instanceof Response) return who;

  let input: z.infer<typeof Body>;
  try {
    input = Body.parse(await req.json());
  } catch {
    return json({ error: "Expected { host, owner, repo, on }." }, 400);
  }
  const ref: RepoRef = { host: input.host, owner: input.owner, repo: input.repo };
  if (!isAllowedRepo(ref)) return json({ error: "That repository isn't on the list." }, 400);

  const host = hostFor(ref.host);
  try {
    if (input.on) {
      const target = webhookTarget(ref.host);
      if (!target) return json({ error: "This server's public address and webhook secret aren't set yet, so nothing can be switched on." }, 409);
      await host.enable(ref, target);
    } else {
      await host.disable(ref);
    }
    console.info(`ai-code-review: ${who.name} switched ${ref.host}:${ref.owner}/${ref.repo} ${input.on ? "on" : "off"}`);
    return json(await status(ref));
  } catch (err) {
    if (err instanceof HostNotConfigured) return json({ error: err.message }, 503);
    if (err instanceof HostError) return json({ error: err.message }, 502);
    console.error("ai-code-review:", err instanceof Error ? err.name : "unknown error");
    return json({ error: `Something went wrong talking to ${host.label}. Try again.` }, 500);
  }
}
