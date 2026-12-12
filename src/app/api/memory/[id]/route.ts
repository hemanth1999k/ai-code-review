import { z } from "zod";

import { deleteMemory, updateMemory } from "@/lib/db/history";
import { getSession } from "@/lib/session";

const json = (body: unknown, status = 200) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
const admin = async () => (await getSession())?.role === "admin";
const idOf = async (ctx: { params: Promise<{ id: string }> }) => {
  const id = Number((await ctx.params).id);
  return Number.isInteger(id) && id > 0 ? id : null;
};

const Body = z.object({ enabled: z.boolean().optional(), text: z.string().trim().min(3).max(600).optional() });

export async function PATCH(req: Request, ctx: { params: Promise<{ id: string }> }) {
  if (!(await admin())) return json({ error: "Admins only." }, 403);
  const id = await idOf(ctx);
  if (!id) return json({ error: "Unknown note." }, 404);
  let input: z.infer<typeof Body>;
  try {
    input = Body.parse(await req.json());
  } catch {
    return json({ error: "Expected { enabled, text }." }, 400);
  }
  try {
    await updateMemory(id, input);
    return json({ ok: true });
  } catch (err) {
    return json({ error: err instanceof Error ? err.message : "Could not save." }, 503);
  }
}

export async function DELETE(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  if (!(await admin())) return json({ error: "Admins only." }, 403);
  const id = await idOf(ctx);
  if (!id) return json({ error: "Unknown note." }, 404);
  try {
    await deleteMemory(id);
    return json({ ok: true });
  } catch (err) {
    return json({ error: err instanceof Error ? err.message : "Could not delete." }, 503);
  }
}
