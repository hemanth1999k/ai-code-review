import { randomBytes } from "node:crypto";

import { cookies } from "next/headers";
import { z } from "zod";

import { cleanName, COOKIE, SESSION_HOURS, signSession } from "@/lib/auth";
import { parseRepos } from "@/lib/config";
import { setupAccess } from "@/lib/setup/access";
import { setupStatus } from "@/lib/setup/status";
import { isSettingKey, saveSettings } from "@/lib/settings";

/**
 * The guided setup's own endpoint.
 *
 * GET   the current status and every setting (secrets as hints only).
 * POST  { values } saves settings into .data/settings.json and the running
 *       process. On the first run, setting ADMIN_PASSWORD also signs the
 *       caller in as admin, so the window in which anyone could run setup
 *       closes the moment step one is saved.
 */
const json = (body: unknown, status = 200) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

export async function GET() {
  const access = await setupAccess();
  if (!access.ok) return json({ error: access.status === 401 ? "You're signed out." : "Not found." }, access.status);
  return json({ firstRun: access.firstRun, status: setupStatus() });
}

const Body = z.object({
  values: z.record(z.string().max(80), z.string().max(4000)),
  name: z.string().max(200).optional(),
});

const ORIGIN = (v: string) => {
  try {
    const u = new URL(v);
    return u.protocol === "https:" && u.hostname !== "localhost" && u.hostname !== "127.0.0.1" && u.pathname === "/" && !u.search && !u.hash ? u.origin : null;
  } catch {
    return null;
  }
};

/** Checks what can be checked without the network. Returns the problem, or null. */
function validate(values: Record<string, string>): string | null {
  const v = (k: string) => values[k]?.trim() ?? "";
  if ("REVIEW_REPOS" in values && v("REVIEW_REPOS") && parseRepos(v("REVIEW_REPOS")).length === 0) return "No valid repository in the list. Use host:owner/repo.";
  if (v("WEBHOOK_BASE_URL") && !ORIGIN(v("WEBHOOK_BASE_URL"))) return "The deployed address must be an https origin with no path, and not localhost.";
  if (v("AI_PROVIDER") && !["claude", "gpt", "both"].includes(v("AI_PROVIDER"))) return "AI_PROVIDER must be claude, gpt or both.";
  if (v("ANTHROPIC_EFFORT") && !["low", "medium", "high", "xhigh", "max"].includes(v("ANTHROPIC_EFFORT"))) return "ANTHROPIC_EFFORT must be low, medium, high, xhigh or max.";
  if (v("MIN_SEVERITY") && !["medium", "low"].includes(v("MIN_SEVERITY"))) return "MIN_SEVERITY must be medium or low.";
  if (v("REVIEW_COMMAND") && !/^[/!@]?[A-Za-z][A-Za-z0-9_-]{1,30}$/.test(v("REVIEW_COMMAND"))) return "The trigger must be a single word, optionally starting with /.";
  for (const k of ["MAX_COST_PER_REVIEW_USD", "MAX_INPUT_TOKENS", "MAX_OUTPUT_TOKENS", "MAX_INLINE_COMMENTS", "LARGE_CHANGE_LINES"]) {
    if (v(k) && !(Number(v(k)) > 0)) return `${k} must be a number above zero.`;
  }
  for (const k of Object.keys(values)) if (k.startsWith("PRICE_") && v(k) && !/^\d+(\.\d+)?\/\d+(\.\d+)?$/.test(v(k))) return `${k} must look like 1.5/12 (input/output per million tokens).`;
  if (v("ADMIN_PASSWORD") && v("ADMIN_PASSWORD").length < 8) return "The admin password needs at least 8 characters.";
  if (v("REVIEWER_PASSWORD") && v("REVIEWER_PASSWORD").length < 8) return "The reviewer password needs at least 8 characters.";
  if (v("ADMIN_PASSWORD") && v("REVIEWER_PASSWORD") && v("ADMIN_PASSWORD") === v("REVIEWER_PASSWORD")) return "Use different passwords for admin and reviewer.";
  return null;
}

export async function POST(req: Request) {
  const access = await setupAccess();
  if (!access.ok) return json({ error: access.status === 401 ? "You're signed out." : "Not found." }, access.status);

  let input: z.infer<typeof Body>;
  try {
    input = Body.parse(await req.json());
  } catch {
    return json({ error: "Expected { values }." }, 400);
  }
  const values: Record<string, string> = {};
  for (const [k, v] of Object.entries(input.values)) if (isSettingKey(k)) values[k] = v;
  if (Object.keys(values).length === 0) return json({ error: "Nothing to save." }, 400);
  const problem = validate(values);
  if (problem) return json({ error: problem }, 400);

  // A password needs a secret to sign the cookie with. Make one if there is none anywhere.
  if (values.ADMIN_PASSWORD && !process.env.SESSION_SECRET && !values.SESSION_SECRET) values.SESSION_SECRET = randomBytes(32).toString("hex");
  if (values.WEBHOOK_BASE_URL) values.WEBHOOK_BASE_URL = ORIGIN(values.WEBHOOK_BASE_URL) as string;

  const saved = saveSettings(values);
  const keys = Object.keys(values).join(", ");
  console.info(`ai-code-review: ${access.name ?? "first-run setup"} saved settings (${keys})${saved.persisted ? "" : " (not persisted: " + saved.reason + ")"}`);

  // First run: whoever set the admin password is the admin, signed in now.
  if (access.firstRun && values.ADMIN_PASSWORD) {
    (await cookies()).set(COOKIE, signSession({ role: "admin", name: cleanName(input.name ?? "") }, process.env.SESSION_SECRET as string), {
      httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", path: "/", maxAge: SESSION_HOURS * 3600,
    });
  }
  return json({ persisted: saved.persisted, reason: saved.reason ?? null, status: setupStatus() });
}
