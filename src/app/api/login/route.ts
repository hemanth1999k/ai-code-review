import { cookies } from "next/headers";
import { z } from "zod";

import { cleanName, COOKIE, roleForPassword, SESSION_HOURS, signInEnabled, signSession } from "@/lib/auth";

const Body = z.object({ password: z.string().min(1).max(500), name: z.string().max(200).optional() });

/** Signs in with one of the shared passwords and sets the session cookie. */
export async function POST(req: Request) {
  if (!signInEnabled()) return Response.json({ error: "Sign-in is not set up on this server." }, { status: 503 });

  let input: z.infer<typeof Body>;
  try {
    input = Body.parse(await req.json());
  } catch {
    return Response.json({ error: "Enter the password." }, { status: 400 });
  }

  // A fixed pause on every attempt, right or wrong, blunts password guessing.
  await new Promise((resolve) => setTimeout(resolve, 400));
  const role = roleForPassword(input.password);
  if (!role) return Response.json({ error: "That password is not right." }, { status: 401 });

  (await cookies()).set(COOKIE, signSession({ role, name: cleanName(input.name ?? "") }, process.env.SESSION_SECRET as string), {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: SESSION_HOURS * 3600,
  });
  return Response.json({ role });
}
