import { getReviewRecord } from "@/lib/db/history";
import { getSession } from "@/lib/session";

/** Where a background review stands, for the web page that queued it. */
const json = (body: unknown, status = 200) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  if (!(await getSession())) return json({ error: "You're signed out. Reload to sign in." }, 401);
  const id = Number((await ctx.params).id);
  if (!Number.isInteger(id) || id <= 0) return json({ error: "Unknown review." }, 404);
  const rec = await getReviewRecord(id);
  if (!rec) return json({ error: "Unknown review." }, 404);
  let result: unknown = null;
  try {
    result = rec.review.result ? JSON.parse(rec.review.result) : null;
  } catch {
    result = null;
  }
  return json({ status: rec.review.status, error: rec.review.error, result });
}
