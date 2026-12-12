import { serve } from "inngest/next";

import { functions, inngest } from "@/lib/jobs/review";

/**
 * Inngest calls this to run review steps. Requests are signed with
 * INNGEST_SIGNING_KEY, which the SDK checks; with INNGEST_DEV=1 the local dev
 * server may call it unsigned.
 */
export const maxDuration = 300;

export const { GET, POST, PUT } = serve({ client: inngest, functions });
