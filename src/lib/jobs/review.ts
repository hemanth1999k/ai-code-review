import { Inngest } from "inngest";

import { finishRecord, loadMemory, recordDismissals, startRecord, updateRecord } from "../db/history";
import { ProviderError, pickProviders, type ProviderId } from "../engine/providers";
import { finishReview, prepareReview, ReviewError, runAgentTask, runReview, verifyFindings, type AgentRun, type Prepared, type ReviewResult, type VerifyRun } from "../engine/run";
import { hostFor } from "../hosts";
import type { PullRef } from "../hosts/types";
import { beginPublish, loadAnswered, postFailure, postResult, reviewAndPublish, type Outcome, type Started } from "../publish";
import { applySettings } from "../settings";

/**
 * Reviews in the background, on Inngest, when it is configured
 * (INNGEST_EVENT_KEY and INNGEST_SIGNING_KEY in production, or INNGEST_DEV=1
 * with the local dev server). The webhook and the web page only queue a
 * review; this function runs it as durable steps:
 *
 *   start -> remember replies -> prepare (triage) -> one step per agent, in
 *   parallel -> verify -> finish and post
 *
 * Each step gets the host's full function time, a failed step is retried on
 * its own, and nothing is lost if a step's machine goes away. Without Inngest
 * the same steps run one after another in the request, as in v2.
 */
export const REVIEW_EVENT = "ai-code-review/review.requested";

export interface ReviewJob {
  ref: PullRef;
  providers?: ProviderId[] | "all";
  deep: boolean;
  requestedBy: string;
  command: string;
  /** Post to the pull request, or only preview (the result goes to the history store). */
  post: boolean;
  reviewId: number | null;
}

export const jobsEnabled = (env: Record<string, string | undefined> = process.env) =>
  (env.JOBS ?? "").toLowerCase() !== "off" && !!(env.INNGEST_EVENT_KEY || env.INNGEST_DEV);

export const inngest = new Inngest({ id: "ai-code-review" });

const known = (err: unknown) => err instanceof ReviewError || err instanceof ProviderError;
const messageOf = (err: unknown) => (known(err) ? (err as Error).message : "The review failed unexpectedly.");

export const reviewFunction = inngest.createFunction(
  {
    id: "review-pull-request",
    triggers: [{ event: REVIEW_EVENT }],
    retries: 2,
    // One review per pull request at a time; the PR's "running" note is the second lock.
    concurrency: [{ key: "event.data.ref.host + ':' + event.data.ref.owner + '/' + event.data.ref.repo + '#' + string(event.data.ref.number)", limit: 1 }],
  },
  async ({ event, step }) => {
    applySettings();
    const job = event.data as ReviewJob;
    const host = hostFor(job.ref.host);
    const target = { host, ref: job.ref, command: job.command };
    const providers = pickProviders(job.providers);
    if (!providers) {
      await step.run("no-model", () => updateRecord(job.reviewId, { status: "failed", error: "No API key for the model that was asked for.", finishedAt: new Date() }));
      return { status: "failed" };
    }

    let started: Started | null = null;
    if (job.post) {
      const begun = await step.run("start", () => beginPublish({ ...target, labels: providers.map((p) => p.label), deep: job.deep }));
      if (begun.status === "busy") {
        await step.run("busy", () => updateRecord(job.reviewId, { status: "busy", finishedAt: new Date() }));
        return { status: "busy" };
      }
      started = begun.started as Started;
      await step.run("remember-replies", () => recordDismissals(job.ref, started!.answered));
    }
    await step.run("running", () => updateRecord(job.reviewId, { status: "running" }));

    const prepared = await step.run("prepare", async () => {
      try {
        const answered = started?.answered ?? (await loadAnswered(host, job.ref));
        const p = await prepareReview({ host, ref: job.ref, providers, requestedBy: job.requestedBy, deep: job.deep, answered, command: job.command, memory: (files) => loadMemory(job.ref, files) });
        return { ok: true as const, p };
      } catch (err) {
        if (!known(err)) throw err;
        return { ok: false as const, message: messageOf(err) };
      }
    });
    if (!prepared.ok) {
      await step.run("fail", async () => {
        if (started) await postFailure(target, started, prepared.message);
        await updateRecord(job.reviewId, { status: "failed", error: prepared.message, finishedAt: new Date() });
      });
      return { status: "failed", message: prepared.message };
    }
    const p = prepared.p as unknown as Prepared;

    const runs = (await Promise.all(p.tasks.map((t) => step.run(`agent-${t.key}`, () => runAgentTask(p, t, { host }))))) as unknown as AgentRun[];
    if (!runs.some((r) => r.ok)) {
      const message = runs.find((r) => r.error)?.error ?? "The model did not answer.";
      await step.run("fail", async () => {
        if (started) await postFailure(target, started, message);
        await updateRecord(job.reviewId, { status: "failed", error: message, finishedAt: new Date() });
      });
      return { status: "failed", message };
    }

    const verification = (await step.run("verify", () => verifyFindings(p, runs, { host }))) as unknown as VerifyRun | null;

    return step.run("finish", async () => {
      const result = finishReview(p, runs, verification);
      if (!started) {
        await finishRecord(job.reviewId, job.ref, result, "previewed");
        return { status: "previewed" };
      }
      const outcome = await postResult(target, started, result);
      if (outcome.status === "posted") await finishRecord(job.reviewId, job.ref, result, "posted");
      else await updateRecord(job.reviewId, { status: outcome.status, finishedAt: new Date() });
      return { status: outcome.status };
    });
  },
);

export const functions = [reviewFunction];

// ------------------------------------------------------------ entry points

export type Requested =
  | { mode: "queued"; reviewId: number | null }
  | { mode: "posted"; outcome: Outcome; reviewId: number | null }
  | { mode: "previewed"; result: ReviewResult; reviewId: number | null };

/**
 * One review, from either entry point. With a job queue it is queued and this
 * returns at once; without one it runs here (the caller decides whether that
 * happens after the response). A preview is only queued when there is a
 * history store to read the result back from.
 */
export async function requestReview(job: Omit<ReviewJob, "reviewId">, o: { signal?: AbortSignal; canQueuePreview: boolean }): Promise<Requested> {
  const queue = jobsEnabled() && (job.post || o.canQueuePreview);
  const reviewId = await startRecord(job.ref, { requestedBy: job.requestedBy, deep: job.deep, status: queue ? "queued" : "running" });

  if (queue) {
    const sent = await inngest.send({ name: REVIEW_EVENT, data: { ...job, reviewId } });
    await updateRecord(reviewId, { jobId: sent.ids?.[0] ?? null });
    return { mode: "queued", reviewId };
  }

  const providers = pickProviders(job.providers);
  if (!providers) throw new ProviderError("There is no API key for the model that was asked for.", 400);
  const host = hostFor(job.ref.host);
  const memory = (files: string[]) => loadMemory(job.ref, files);

  if (job.post) {
    const outcome = await reviewAndPublish({
      host, ref: job.ref, providers, requestedBy: job.requestedBy, command: job.command, deep: job.deep, memory,
      onStage: async (stage, s) => {
        if (stage === "busy") await updateRecord(reviewId, { status: "busy", finishedAt: new Date() });
        if (stage === "started" && s) await recordDismissals(job.ref, s.answered);
      },
    });
    if (outcome.status === "posted") await finishRecord(reviewId, job.ref, outcome.result, "posted");
    else if (outcome.status !== "busy") await updateRecord(reviewId, { status: outcome.status, error: outcome.status === "failed" ? outcome.message : null, finishedAt: new Date() });
    return { mode: "posted", outcome, reviewId };
  }

  try {
    const result = await runReview({ host, ref: job.ref, providers, requestedBy: job.requestedBy, signal: o.signal, deep: job.deep, answered: await loadAnswered(host, job.ref), command: job.command, memory });
    await finishRecord(reviewId, job.ref, result, "previewed");
    return { mode: "previewed", result, reviewId };
  } catch (err) {
    await updateRecord(reviewId, { status: "failed", error: messageOf(err), finishedAt: new Date() });
    throw err;
  }
}
