import { cookies } from "next/headers";
import { redirect } from "next/navigation";

import { COOKIE, verifySession, type Session } from "./auth";
import { applySettings } from "./settings";

/** The signed-in person, or null. Safe to call from any server component or route. */
export async function getSession(): Promise<Session | null> {
  applySettings();
  return verifySession((await cookies()).get(COOKIE)?.value, process.env.SESSION_SECRET);
}

/** First statement of every page: signed out goes to the sign-in page. */
export async function requireSession(): Promise<Session> {
  const session = await getSession();
  if (!session) redirect("/login");
  return session;
}
