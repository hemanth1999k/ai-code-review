import { z } from "zod";

import { commandWord } from "@/lib/command";
import { isAllowedRepo } from "@/lib/config";
import { dbConfigured } from "@/lib/db";
import { verifierModel } from "@/lib/engine/agents";
import { availableProviders, pickProviders, PROVIDER_IDS, ProviderError } from "@/lib/engine/providers";
import { ReviewError } from "@/lib/engine/run";
import { HostError, HostNotConfigured } from "@/lib/hosts";
import { jobsEnabled, requestReview } from "@/lib/jobs/review";
import { parsePullRequestUrl } from "@/lib/pr-url";
import { getSession } from "@/lib/session";

/**
 * Runs a review from the web page.
 *
 * GET  the models that have a key, for the form, and whether reviews run in
 *      the background.
 * POST { url, providers, post, deep } reviews that pull request. With post
 *      true the comments go onto the pull request; otherwise it is a preview
 *      and nothing is written to the code host. With a job queue the answer is
 *      { queued, reviewId } and the page polls /api/reviews/<id>.
 *
 * Anyone signed in may call it, for repositories in REVIEW_REPOS.
 */
export const maxDuration = 300;

const json = (body: unknown, status = 200) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

export async function GET() {
  if (!(await getSession())) return json({ error: "You're signed out. Reload to sign in." }, 401);
  const all = availableProviders();
  const verifier = verifierModel(all.slice(0, 1), all);
  return json({
    providers: all.map((p) => ({ id: p.id, label: p.label, model: p.model })),
    background: jobsEnabled(),
    history: dbConfigured(),
    verifier: verifier ? `${verifier.label} · ${verifier.model}` : null,
  });
}

const Body = z.object({
  url: z.string().min(1).max(500),
  providers: z.array(z.enum(PROVIDER_IDS)).min(1).max(PROVIDER_IDS.length).optional(),
  post: z.boolean().optional(),
  deep: z.boolean().optional(),
});

export async function POST(req: Request) {
  const session = await getSession();
  if (!session) return json({ error: "You're signed out. Reload to sign in." }, 401);

  let input: z.infer<typeof Body>;
  try {
    input = Body.parse(await req.json());
  } catch {
    return json({ error: "Expected { url, providers, post, deep }." }, 400);
  }

  const ref = parsePullRequestUrl(input.url);
  if (!ref) return json({ error: "That doesn't look like a Bitbucket or GitHub pull request link." }, 400);
  if (!isAllowedRepo(ref)) return json({ error: "This server isn't set up for that repository." }, 403);
  if (!pickProviders(input.providers)) return json({ error: "A chosen model has no API key set." }, 503);

  const label = `${ref.host}:${ref.owner}/${ref.repo}#${ref.number}`;
  try {
    const r = await requestReview(
      { ref, providers: input.providers, requestedBy: session.name, command: commandWord(), deep: !!input.deep, post: !!input.post },
      { signal: req.signal, canQueuePreview: dbConfigured() },
    );
    if (r.mode === "queued") {
      console.info(`ai-code-review: ${session.name} queued ${label}${input.post ? "" : " (preview)"}`);
      return json({ queued: true, reviewId: r.reviewId }, 202);
    }
    if (r.mode === "previewed") {
      // Metadata only: never the diff, the prompt, or the model's text.
      console.info(`ai-code-review: ${session.name} previewed ${label} with ${r.result.model} in ${r.result.seconds}s`);
      return json({ ...r.result, findings: undefined, reviewId: r.reviewId });
    }
    const outcome = r.outcome;
    console.info(`ai-code-review: ${session.name} asked for ${label}: ${outcome.status}`);
    if (outcome.status === "busy") return json({ error: "That pull request is already being reviewed. Give it a minute." }, 409);
    if (outcome.status === "failed") return json({ error: outcome.message }, 422);
    if (outcome.status === "stale") return json({ error: "The pull request got new commits during the review. Nothing was posted. Run it again." }, 409);
    return json({ ...outcome.result, findings: undefined, posted: true, postedInline: outcome.inline, reviewId: r.reviewId });
  } catch (err) {
    if (err instanceof ReviewError || err instanceof ProviderError) return json({ error: err.message }, err.status);
    if (err instanceof HostNotConfigured) return json({ error: err.message }, 503);
    if (err instanceof HostError) return json({ error: err.message }, 502);
    console.error("ai-code-review:", err instanceof Error ? err.name : "unknown error");
    return json({ error: "The review failed unexpectedly. Try again." }, 500);
  }
}
