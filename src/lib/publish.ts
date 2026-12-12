import type { AnsweredFinding } from "./engine/prompt";
import type { Provider } from "./engine/providers";
import { ProviderError } from "./engine/providers";
import { ReviewError, runReview, type MemoryContext, type ReviewResult } from "./engine/run";
import type { CodeHost, HostComment, PullRef } from "./hosts/types";

/**
 * Runs a review and leaves it on the pull request: one summary comment and one
 * comment per finding. There is no database, so the bot recognises its own
 * comments by a short tag on their last line and uses them as its memory:
 *
 *   ai-code-review:summary            the summary, updated in place on every run
 *   ai-code-review:running:<commit>   the summary while a review is in progress
 *   ai-code-review:finding            an inline finding
 *
 * On GitHub the tag is an HTML comment, which readers never see. Bitbucket
 * shows HTML comments as text, so there it is a small code span instead.
 *
 * A re-run replaces the bot's earlier inline findings with fresh ones. A
 * finding someone has replied to is left alone, so no conversation is ever
 * deleted, and it is not raised a second time: the reply is the team's answer.
 * Comments written by people are never edited or removed.
 */
const KINDS = "(summary|running:[0-9a-f]{6,40}|finding)";
const TAG = new RegExp(`(?:\`ai-code-review:${KINDS}\`|<!-- ai-code-review:${KINDS} -->)\\s*$`);
const RUNNING_STALE_MS = 10 * 60 * 1000;

export function tagOf(body: string): string | null {
  const m = TAG.exec(body);
  return m ? (m[1] ?? m[2] ?? null) : null;
}
export const isBotComment = (body: string) => tagOf(body) !== null;

export const tagged = (body: string, tag: string, hidden: boolean) =>
  `${body}\n\n${hidden ? `<!-- ai-code-review:${tag} -->` : `\`ai-code-review:${tag}\``}`;

export interface Existing {
  summary: HostComment | null;
  findings: HostComment[];
  /** Ids of the bot's findings that have at least one reply under them. */
  replied: Set<string>;
  /** Those findings, with what people said, for the next review. */
  answered: AnsweredFinding[];
}

const untag = (body: string) => body.replace(TAG, "").trim();
const plain = (s: string) => s.replace(/\s+/g, " ").trim();

/** Reads the area and title back out of a posted finding: "**🟡 Medium · Security**" then "**title**". */
export function readFinding(body: string): { category: string | null; title: string | null } {
  const blocks = untag(body).split(/\n\s*\n/).map((b) => b.trim());
  const head = /·\s*([A-Za-z]+)\*\*\s*$/.exec(blocks[0] ?? "");
  const title = /^\*\*(.+)\*\*$/.exec(blocks[1] ?? "");
  return { category: head ? head[1].toLowerCase() : null, title: title ? title[1] : null };
}

export function sortComments(comments: HostComment[]): Existing {
  const mine = comments.filter((c) => isBotComment(c.body));
  const findings = mine.filter((c) => tagOf(c.body) === "finding");
  const findingIds = new Set(findings.map((c) => c.id));

  // A reply to a reply still belongs to the finding at the top of the thread.
  const byId = new Map(comments.map((c) => [c.id, c]));
  const rootOf = (c: HostComment): string | null => {
    let at: HostComment | undefined = c;
    for (let hop = 0; at && at.parentId !== null && hop < 20; hop += 1) at = byId.get(at.parentId);
    return at && at !== c && findingIds.has(at.id) ? at.id : null;
  };
  const replies = new Map<string, string[]>();
  for (const c of comments) {
    if (isBotComment(c.body)) continue;
    const root = rootOf(c);
    if (root === null) continue;
    replies.set(root, [...(replies.get(root) ?? []), plain(c.body).slice(0, 300)]);
  }

  return {
    summary: mine.find((c) => tagOf(c.body) !== "finding") ?? null,
    findings,
    replied: new Set(replies.keys()),
    answered: findings
      .filter((f) => replies.has(f.id))
      .map((f) => ({ file: f.path, line: f.line, finding: plain(untag(f.body)).slice(0, 900), replies: (replies.get(f.id) ?? []).slice(0, 5), ...readFinding(f.body) })),
  };
}

/** The answered findings on a pull request, for a preview that posts nothing. */
export async function loadAnswered(host: CodeHost, ref: PullRef): Promise<AnsweredFinding[]> {
  return sortComments(await host.listComments(ref)).answered;
}

export type Outcome =
  | { status: "posted"; inline: number; result: ReviewResult }
  | { status: "busy" }
  | { status: "stale" }
  | { status: "failed"; message: string };

export interface PublishOptions {
  host: CodeHost;
  ref: PullRef;
  providers: Provider[];
  requestedBy: string;
  /** How people ask for a review, shown in "ask again" messages. */
  command: string;
  /** Let the models look things up in the rest of the repository. */
  deep?: boolean;
  /** Overridable so tests do not depend on the clock. */
  now?: number;
  /** What the team already knows about the repository, from the history store. */
  memory?: (changedFiles: string[]) => Promise<MemoryContext>;
  /** Told about each stage, for the history store. */
  onStage?: (stage: "started" | "busy", started?: Started) => Promise<void> | void;
}

/** Where a started review stands, as plain data, so a job queue can carry it between steps. */
export interface Started {
  summaryId: string;
  head: string;
  /** The bot's earlier findings, by id, and which of them have replies. */
  oldFindings: string[];
  replied: string[];
  answered: AnsweredFinding[];
}

export interface Target {
  host: CodeHost;
  ref: PullRef;
  /** How people ask for a review, shown in "ask again" messages. */
  command: string;
}

/** When a "running" note was written, read back from the note itself. */
const startedAt = (c: HostComment): number | null => {
  const m = /started (\d{13})/.exec(c.body);
  return m ? Number(m[1]) : null;
};

/**
 * Takes the pull request for one review: refuses when another review is still
 * running, otherwise leaves a "reading" note and reads back the team's earlier replies.
 */
export async function beginPublish(o: Target & { labels: string[]; deep?: boolean; now?: number }): Promise<{ status: "busy" } | { status: "started"; started: Started }> {
  const { host, ref } = o;
  const now = o.now ?? Date.now();
  const tag = (body: string, kind: string) => tagged(body, kind, host.hidesHtmlComments);
  const pr = await host.getPullRequest(ref);
  const before = sortComments(await host.listComments(ref));

  // Two people asking at once, or the host delivering twice: the first run wins.
  if (before.summary && tagOf(before.summary.body)?.startsWith("running:")) {
    const started = startedAt(before.summary);
    if (started !== null && now - started < RUNNING_STALE_MS) return { status: "busy" };
  }

  const short = pr.head.slice(0, 12);
  const team = o.labels.length > 1 ? o.labels.join(" and ") : (o.labels[0] ?? "its review team");
  const note = tag(
    `**AI Code Review** is reading this pull request at \`${short}\` with ${team}${o.deep ? ", and checking the rest of the repository as it goes. This takes a few minutes" : ""}. Comments will appear here shortly.\n\n_started ${now}_`,
    `running:${short}`,
  );
  let summaryId: string;
  if (before.summary) {
    await host.updateSummary(ref, before.summary.id, note);
    summaryId = before.summary.id;
  } else {
    summaryId = await host.createSummary(ref, note);
  }
  return {
    status: "started",
    started: { summaryId, head: pr.head, oldFindings: before.findings.map((f) => f.id), replied: [...before.replied], answered: before.answered },
  };
}

/** Leaves the failure on the pull request, naming the command to try again. */
export async function postFailure(o: Target, s: Started, message: string): Promise<void> {
  await o.host.updateSummary(o.ref, s.summaryId, tagged(`**AI Code Review** could not review this pull request.\n\n${message}\n\nComment \`${o.command}\` to try again.`, "summary", o.host.hidesHtmlComments));
}

/** Posts a finished review: replaces the bot's earlier findings (except answered ones), then the summary. */
export async function postResult(o: Target, s: Started, result: ReviewResult): Promise<Outcome> {
  const { host, ref } = o;
  const tag = (body: string, kind: string) => tagged(body, kind, host.hidesHtmlComments);
  const short = s.head.slice(0, 12);

  // New commits arrived while the review ran: its line numbers may no longer be right.
  const after = await host.getPullRequest(ref);
  if (after.head !== s.head) {
    await host.updateSummary(
      ref, s.summaryId,
      tag(`**AI Code Review** reviewed \`${short}\`, but this pull request has new commits since. Nothing was posted. Comment \`${o.command}\` to review the latest.`, "summary"),
    );
    return { status: "stale" };
  }

  // Replace earlier findings, except any that started a conversation.
  const replied = new Set(s.replied);
  for (const old of s.oldFindings) {
    if (replied.has(old)) continue;
    try {
      await host.deleteInline(ref, old);
    } catch {
      // A finding that cannot be removed is left where it is; the new review still posts.
    }
  }

  let posted = 0;
  const failed: string[] = [];
  for (const c of result.inline) {
    try {
      await host.createInline(ref, tag(c.body, "finding"), { path: c.file, line: c.line, side: c.side }, s.head);
      posted += 1;
    } catch {
      failed.push(`\`${c.file}:${c.line}\``);
    }
  }

  const tail = failed.length ? `\n\n${host.label} refused ${failed.length} inline comment${failed.length === 1 ? "" : "s"}: ${failed.join(", ")}.` : "";
  await host.updateSummary(ref, s.summaryId, tag(`${result.summary}${tail}`, "summary"));
  return { status: "posted", inline: posted, result };
}

/** The whole thing in this process: take the pull request, review it, post. */
export async function reviewAndPublish(o: PublishOptions): Promise<Outcome> {
  const target: Target = { host: o.host, ref: o.ref, command: o.command };
  const begun = await beginPublish({ ...target, labels: o.providers.map((p) => p.label), deep: o.deep, now: o.now });
  if (begun.status === "busy") {
    await o.onStage?.("busy");
    return { status: "busy" };
  }
  const s = begun.started;
  await o.onStage?.("started", s);

  let result: ReviewResult;
  try {
    result = await runReview({ host: o.host, ref: o.ref, providers: o.providers, requestedBy: o.requestedBy, deep: o.deep, answered: s.answered, command: o.command, memory: o.memory });
  } catch (err) {
    const known = err instanceof ReviewError || err instanceof ProviderError;
    const message = known ? (err as Error).message : "The review failed unexpectedly.";
    await postFailure(target, s, message);
    if (!known) throw err;
    return { status: "failed", message };
  }
  return postResult(target, s, result);
}
