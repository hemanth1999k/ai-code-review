import { createHash, createHmac, timingSafeEqual } from "node:crypto";

/**
 * Sign-in for the web page. Deliberately small: two shared passwords and a
 * signed cookie, no user table and no outside identity provider.
 *
 * ADMIN_PASSWORD     may review, and may switch repositories on and off.
 * REVIEWER_PASSWORD  optional. May review only.
 * SESSION_SECRET     signs the cookie. Any long random string.
 *
 * With no ADMIN_PASSWORD the page cannot be signed in to at all. The comment
 * trigger on the code host does not use this and keeps working.
 *
 * To put real single sign-on in front of the page instead, replace this file
 * and src/lib/session.ts; nothing else reads the cookie.
 */
export type Role = "admin" | "reviewer";

export interface Session {
  role: Role;
  /** What the person typed as their name. Shown as "Requested by" on a review. */
  name: string;
}

export const COOKIE = "acr_session";
export const SESSION_HOURS = 12;

const digest = (s: string) => createHash("sha256").update(s, "utf8").digest();
/** Compares two secrets without leaking where they differ, whatever their lengths. */
const same = (a: string, b: string) => timingSafeEqual(digest(a), digest(b));

export function roleForPassword(password: string, env: Record<string, string | undefined> = process.env): Role | null {
  const admin = env.ADMIN_PASSWORD ?? "";
  const reviewer = env.REVIEWER_PASSWORD ?? "";
  if (!password) return null;
  if (admin && same(password, admin)) return "admin";
  if (reviewer && same(password, reviewer)) return "reviewer";
  return null;
}

export const signInEnabled = (env: Record<string, string | undefined> = process.env) => !!env.ADMIN_PASSWORD && !!env.SESSION_SECRET;

export const cleanName = (name: string) => name.replace(/[^\p{L}\p{N} .,'@_-]/gu, "").trim().slice(0, 60) || "someone";

const mac = (payload: string, secret: string) => createHmac("sha256", secret).update(payload, "utf8").digest("hex");

export function signSession(session: Session, secret: string, now = Date.now()): string {
  const payload = Buffer.from(JSON.stringify({ r: session.role, n: session.name, e: now + SESSION_HOURS * 3_600_000 }), "utf8").toString("base64url");
  return `${payload}.${mac(payload, secret)}`;
}

export function verifySession(token: string | undefined, secret: string | undefined, now = Date.now()): Session | null {
  if (!token || !secret) return null;
  const dot = token.lastIndexOf(".");
  if (dot <= 0) return null;
  const payload = token.slice(0, dot);
  if (!same(token.slice(dot + 1), mac(payload, secret))) return null;
  try {
    const d = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as { r?: unknown; n?: unknown; e?: unknown };
    if ((d.r !== "admin" && d.r !== "reviewer") || typeof d.e !== "number" || d.e <= now) return null;
    return { role: d.r, name: typeof d.n === "string" ? cleanName(d.n) : "someone" };
  } catch {
    return null;
  }
}
