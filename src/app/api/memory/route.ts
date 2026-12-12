import { z } from "zod";

import { parseRepos } from "@/lib/config";
import { addMemory, listDismissals, listMemory } from "@/lib/db/history";
import { dbConfigured } from "@/lib/db";
import { getSession } from "@/lib/session";

/**
 * The team's memory, for admins: notes every reviewer of a repository is
 * given, rules proposed from repeated dismissals, and the dismissals themselves.
 */
const json = (body: unknown, status = 200) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

const admin = async () => (await getSession())?.role === "admin";

export async function GET() {
  if (!(await admin())) return json({ error: "Admins only." }, 403);
  if (!dbConfigured()) return json({ enabled: false, memory: [], dismissals: [], repos: [] });
  const repos = parseRepos(process.env.REVIEW_REPOS).map((r) => `${r.host}:${r.owner}/${r.repo}`);
  return json({ enabled: true, memory: await listMemory(), dismissals: await listDismissals(), repos });
}

const Body = z.object({
  repo: z.string().min(3).max(200),
  kind: z.enum(["convention", "trusted_helper", "rule"]),
  text: z.string().trim().min(3).max(600),
});

export async function POST(req: Request) {
  if (!(await admin())) return json({ error: "Admins only." }, 403);
  let input: z.infer<typeof Body>;
  try {
    input = Body.parse(await req.json());
  } catch {
    return json({ error: "Expected { repo, kind, text }." }, 400);
  }
  const repos = parseRepos(process.env.REVIEW_REPOS).map((r) => `${r.host}:${r.owner}/${r.repo}`);
  if (!repos.includes(input.repo)) return json({ error: "That repository is not in REVIEW_REPOS." }, 400);
  try {
    await addMemory(input.repo, input.kind, input.text);
    return json({ ok: true });
  } catch (err) {
    return json({ error: err instanceof Error ? err.message : "Could not save." }, 503);
  }
}
