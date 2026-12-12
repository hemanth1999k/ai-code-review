import { deleteDismissal } from "@/lib/db/history";
import { getSession } from "@/lib/session";

/** Forgets one dismissal, so that finding may be raised again. Admins only. */
const json = (body: unknown, status = 200) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

export async function DELETE(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  if ((await getSession())?.role !== "admin") return json({ error: "Admins only." }, 403);
  const id = Number((await ctx.params).id);
  if (!Number.isInteger(id) || id <= 0) return json({ error: "Unknown dismissal." }, 404);
  try {
    await deleteDismissal(id);
    return json({ ok: true });
  } catch (err) {
    return json({ error: err instanceof Error ? err.message : "Could not delete." }, 503);
  }
}
