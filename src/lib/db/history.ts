import { and, desc, eq, inArray, sql } from "drizzle-orm";

import type { Found } from "../engine/contract";
import { fingerprintKey } from "../engine/findings";
import type { MemoryContext, ReviewResult } from "../engine/orchestrate";
import type { AnsweredFinding } from "../engine/prompt";
import { redact } from "../engine/redact";
import type { PullRef, RepoRef } from "../hosts/types";
import { getDb } from "./index";
import { dismissals, findings, memory, reviews } from "./schema";

/**
 * Cross-pull-request memory, on top of the history store:
 *
 *  - a reply under a finding that reads like a dismissal ("intentional",
 *    "won't fix", "false positive", "handled in middleware"...) is stored, and
 *    the same finding in the same file is never raised again, on any pull request;
 *  - the reasons people gave are shown to the reviewers as team memory;
 *  - notes the team writes on the Memory page (conventions, trusted helpers,
 *    rules) are shown to every reviewer of that repository;
 *  - when the same kind of finding is dismissed on three or more pull
 *    requests, a rule is proposed (switched off until someone approves it).
 *
 * Every function here does nothing without a database, and none of them ever
 * lets a database error stop a review.
 */
export const repoKey = (r: RepoRef) => `${r.host}:${r.owner}/${r.repo}`;

const quiet = async <T>(fallback: T, fn: () => Promise<T>): Promise<T> => {
  try {
    return await fn();
  } catch (err) {
    console.error("ai-code-review history:", err instanceof Error ? err.message.slice(0, 200) : "unknown error");
    return fallback;
  }
};

const DISMISSAL =
  /\b(intentional(ly)?|on purpose|by design|expected( behaviou?r)?|won'?t ?fix|wontfix|false positive|not (a|an) (real )?(issue|bug|problem|concern)|not applicable|n\/a|ignore( this)?|safe (here|because)|already (handled|validated|checked|sanitized|sanitised|escaped)|handled (in|by|elsewhere|upstream)|this is fine|acceptable risk|accepted risk|known (issue|limitation))\b/i;

/** Whether a reply turns a finding down, rather than accepting it ("fixed, thanks"). */
export function isDismissal(reply: string): boolean {
  return DISMISSAL.test(reply) && !/\b(fixed|good catch|will fix|done|addressed|thanks?,? fixing)\b/i.test(reply);
}

const norm = (s: string) => s.toLowerCase().replace(/\s+/g, " ").trim();

/** What the reviewers of one pull request should know, for the files it changes. */
export async function loadMemory(repo: RepoRef, changedFiles: string[]): Promise<MemoryContext> {
  const empty: MemoryContext = { notes: [], dismissed: [] };
  return quiet(empty, async () => {
    const db = await getDb();
    if (!db) return empty;
    const key = repoKey(repo);
    const notes = await db.select().from(memory).where(and(eq(memory.repo, key), eq(memory.enabled, true))).orderBy(memory.id).limit(60);
    const files = changedFiles.slice(0, 500);
    const past = files.length
      ? await db.select().from(dismissals).where(and(eq(dismissals.repo, key), inArray(dismissals.file, files))).orderBy(desc(dismissals.createdAt)).limit(200)
      : [];
    return {
      notes: [
        ...notes.map((n) => `${n.kind === "trusted_helper" ? "Trusted helper" : n.kind === "rule" ? "Rule" : "Convention"}: ${n.text}`),
        ...past.slice(0, 20).map((d) => `Dismissed before in ${d.file}: "${d.title ?? d.category ?? "a finding"}". The team said: ${d.reason}`),
      ],
      dismissed: past.map((d) => ({ file: d.file, line: null, category: d.category, title: d.title })),
    };
  });
}

/** Stores the dismissals among this pull request's replies, and proposes rules from repeated ones. */
export async function recordDismissals(ref: PullRef, answered: AnsweredFinding[]): Promise<number> {
  return quiet(0, async () => {
    const db = await getDb();
    if (!db) return 0;
    const key = repoKey(ref);
    let stored = 0;
    for (const a of answered) {
      const reason = a.replies.find(isDismissal);
      if (!reason || !a.file || !a.title) continue;
      const fingerprint = fingerprintKey({ file: a.file, category: (a.category ?? "") as never, title: a.title });
      await db
        .insert(dismissals)
        .values({ repo: key, fingerprint, file: a.file, category: a.category, title: a.title, reason: redact(reason).text.slice(0, 400), pr: ref.number })
        .onConflictDoUpdate({ target: [dismissals.repo, dismissals.fingerprint], set: { reason: redact(reason).text.slice(0, 400), pr: ref.number } });
      // Earlier records of that finding on this pull request are now dismissed.
      await db.update(findings).set({ status: "dismissed" }).where(and(eq(findings.repo, key), eq(findings.pr, ref.number), eq(findings.fingerprint, fingerprint)));
      stored += 1;
    }
    if (stored) await proposeRules(key);
    return stored;
  });
}

/** Three or more pull requests dismissing the same kind of finding make a proposed rule. */
async function proposeRules(key: string) {
  const db = await getDb();
  if (!db) return;
  const rows = await db.select().from(dismissals).where(eq(dismissals.repo, key)).limit(2000);
  const groups = new Map<string, typeof rows>();
  for (const r of rows) {
    const pattern = `${r.category ?? ""}|${norm(r.title ?? "")}`;
    groups.set(pattern, [...(groups.get(pattern) ?? []), r]);
  }
  for (const [pattern, list] of groups) {
    const prs = new Set(list.map((r) => r.pr));
    if (prs.size < 3) continue;
    const reasons = [...new Set(list.map((r) => r.reason))].slice(0, 3).map((r) => `"${r.slice(0, 160)}"`).join("; ");
    const text = `Findings like "${list[0].title}" (${list[0].category ?? "any area"}) have been dismissed on ${prs.size} pull requests. Reasons given: ${reasons}. Do not raise this kind of finding unless the code clearly differs.`;
    await db.insert(memory).values({ repo: key, kind: "rule", text, source: "auto", enabled: false, pattern }).onConflictDoNothing();
  }
}

/** A review has started (or been queued). Returns its id, or null without a database. */
export async function startRecord(ref: PullRef, o: { requestedBy: string; deep: boolean; status: "queued" | "running"; jobId?: string }): Promise<number | null> {
  return quiet(null, async () => {
    const db = await getDb();
    if (!db) return null;
    const [row] = await db.insert(reviews).values({ repo: repoKey(ref), pr: ref.number, requestedBy: o.requestedBy.slice(0, 120), status: o.status, deep: o.deep, jobId: o.jobId ?? null }).returning({ id: reviews.id });
    return row.id;
  });
}

export async function updateRecord(id: number | null, set: Partial<typeof reviews.$inferInsert>): Promise<void> {
  if (id === null) return;
  await quiet(undefined, async () => {
    const db = await getDb();
    if (!db) return;
    await db.update(reviews).set(set).where(eq(reviews.id, id));
  });
}

/** A finished review: its numbers, its summary, and every finding. Marks earlier findings that were not raised again. */
export async function finishRecord(id: number | null, ref: PullRef, result: ReviewResult, status: "posted" | "previewed"): Promise<void> {
  if (id === null) return;
  await quiet(undefined, async () => {
    const db = await getDb();
    if (!db) return;
    const key = repoKey(ref);
    await db
      .update(reviews)
      .set({
        status,
        head: result.pullRequest.head,
        title: result.pullRequest.title.slice(0, 300),
        url: result.pullRequest.url,
        models: result.model.slice(0, 300),
        costUsd: result.costUsd,
        inputTokens: result.inputTokens,
        outputTokens: result.outputTokens,
        seconds: result.seconds,
        summary: result.summary,
        team: JSON.stringify({ agents: result.agents, verifier: result.verifier ?? null, memoryUsed: result.memoryUsed }),
        result: JSON.stringify({ ...result, findings: undefined }),
        finishedAt: new Date(),
      })
      .where(eq(reviews.id, id));

    const rows = result.findings.map(({ finding: f, placement }) => toRow(id, key, ref.number, f, placement));
    if (rows.length) await db.insert(findings).values(rows);

    // Earlier open findings on this pull request that this review did not raise again.
    if (status === "posted") {
      const now = new Set(rows.map((r) => r.fingerprint));
      const open = await db.select({ id: findings.id, fingerprint: findings.fingerprint }).from(findings).where(and(eq(findings.repo, key), eq(findings.pr, ref.number), eq(findings.status, "open"), sql`${findings.reviewId} <> ${id}`));
      const gone = open.filter((o) => !now.has(o.fingerprint)).map((o) => o.id);
      if (gone.length) await db.update(findings).set({ status: "fixed" }).where(inArray(findings.id, gone));
    }
  });
}

function toRow(reviewId: number, repo: string, pr: number, f: Found, placement: "inline" | "summary" | "minor" | "refuted") {
  return {
    reviewId,
    repo,
    pr,
    fingerprint: fingerprintKey(f),
    file: f.file.slice(0, 500),
    line: f.line,
    category: f.category,
    severity: f.severity,
    cwe: f.cwe ?? null,
    title: f.title.slice(0, 200),
    problem: f.problem.slice(0, 800),
    fix: f.fix.slice(0, 800),
    evidence: redact(f.evidence).text.slice(0, 600),
    foundBy: f.foundBy.join(", ").slice(0, 300),
    verdict: f.verdict ?? null,
    verdictReason: f.verdictReason?.slice(0, 600) ?? null,
    placement,
    status: placement === "refuted" ? "refuted" : "open",
  };
}

// ------------------------------------------------------------ pages

export async function listReviews(limit = 50) {
  return quiet([], async () => {
    const db = await getDb();
    if (!db) return [];
    return db.select({
      id: reviews.id, repo: reviews.repo, pr: reviews.pr, title: reviews.title, url: reviews.url, status: reviews.status, deep: reviews.deep,
      models: reviews.models, costUsd: reviews.costUsd, seconds: reviews.seconds, requestedBy: reviews.requestedBy, createdAt: reviews.createdAt, error: reviews.error,
    }).from(reviews).orderBy(desc(reviews.id)).limit(Math.min(limit, 200));
  });
}

export async function getReviewRecord(id: number) {
  return quiet(null, async () => {
    const db = await getDb();
    if (!db) return null;
    const [review] = await db.select().from(reviews).where(eq(reviews.id, id));
    if (!review) return null;
    const list = await db.select().from(findings).where(eq(findings.reviewId, id)).orderBy(findings.id);
    return { review, findings: list };
  });
}

export async function historyStats() {
  return quiet(null, async () => {
    const db = await getDb();
    if (!db) return null;
    const [r] = await db.select({ count: sql<number>`count(*)::int`, cost: sql<number>`coalesce(sum(${reviews.costUsd}), 0)::float` }).from(reviews);
    const byStatus = await db.select({ status: findings.status, count: sql<number>`count(*)::int` }).from(findings).groupBy(findings.status);
    const byVerdict = await db.select({ verdict: findings.verdict, count: sql<number>`count(*)::int` }).from(findings).groupBy(findings.verdict);
    return { reviews: r.count, costUsd: r.cost, byStatus, byVerdict };
  });
}

export async function listMemory(repo?: string) {
  return quiet([], async () => {
    const db = await getDb();
    if (!db) return [];
    return db.select().from(memory).where(repo ? eq(memory.repo, repo) : undefined).orderBy(memory.repo, desc(memory.id)).limit(500);
  });
}

export async function addMemory(repo: string, kind: "convention" | "trusted_helper" | "rule", text: string) {
  const db = await getDb();
  if (!db) throw new Error("No database is configured.");
  await db.insert(memory).values({ repo, kind, text: text.trim().slice(0, 600), source: "manual", enabled: true });
}

export async function updateMemory(id: number, set: { enabled?: boolean; text?: string }) {
  const db = await getDb();
  if (!db) throw new Error("No database is configured.");
  await db.update(memory).set({ ...set, ...(set.text ? { text: set.text.trim().slice(0, 600) } : {}), updatedAt: new Date() }).where(eq(memory.id, id));
}

export async function deleteMemory(id: number) {
  const db = await getDb();
  if (!db) throw new Error("No database is configured.");
  await db.delete(memory).where(eq(memory.id, id));
}

export async function listDismissals(repo?: string) {
  return quiet([], async () => {
    const db = await getDb();
    if (!db) return [];
    return db.select().from(dismissals).where(repo ? eq(dismissals.repo, repo) : undefined).orderBy(desc(dismissals.id)).limit(500);
  });
}

export async function deleteDismissal(id: number) {
  const db = await getDb();
  if (!db) throw new Error("No database is configured.");
  await db.delete(dismissals).where(eq(dismissals.id, id));
}
