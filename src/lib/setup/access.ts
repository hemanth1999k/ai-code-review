import { signInEnabled } from "../auth";
import { getSession } from "../session";
import { applySettings } from "../settings";

/**
 * Who may run the guided setup. Until an admin password exists there is no
 * one to sign in, so the first run is open to whoever reaches the page; the
 * first step sets that password and closes the window. From then on, admins
 * only. Reviewers get the same "not found" a stranger would.
 */
export type SetupAccess = { ok: true; firstRun: boolean; name: string | null } | { ok: false; status: 401 | 404 };

export async function setupAccess(): Promise<SetupAccess> {
  applySettings();
  if (!signInEnabled()) return { ok: true, firstRun: true, name: null };
  const session = await getSession();
  if (!session) return { ok: false, status: 401 };
  if (session.role !== "admin") return { ok: false, status: 404 };
  return { ok: true, firstRun: false, name: session.name };
}
