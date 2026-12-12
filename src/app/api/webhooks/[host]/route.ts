import { after } from "next/server";

import { commandWord, parseCommand, verifySignature } from "@/lib/command";
import { isAllowedRepo } from "@/lib/config";
import { pickProviders } from "@/lib/engine/providers";
import { hostFor, isHostId } from "@/lib/hosts";
import { jobsEnabled, requestReview } from "@/lib/jobs/review";
import { isBotComment, tagged } from "@/lib/publish";
import { applySettings } from "@/lib/settings";

/**
 * Bitbucket and GitHub call this when someone comments on a pull request:
 * /api/webhooks/bitbucket and /api/webhooks/github. These are the only routes
 * with no session, because a code host has no cookie. What protects them is
 * the signature on the raw body, made with a secret only the code host and
 * this deployment hold. Nothing is parsed or trusted before that check passes.
 *
 * The route answers at once and reviews afterwards, because a code host gives
 * a webhook about ten seconds and a review takes minutes. With a job queue
 * the review is queued and runs as durable steps; without one it runs here,
 * after the response, within this function's time limit.
 */
export const maxDuration = 300;

const reply = (status: number, body: string) => new Response(body, { status, headers: { "Cache-Control": "no-store" } });

export async function POST(req: Request, ctx: { params: Promise<{ host: string }> }) {
  applySettings();
  const { host: hostId } = await ctx.params;
  if (!isHostId(hostId)) return reply(404, "unknown host");
  const host = hostFor(hostId);

  const raw = await req.text();
  if (!verifySignature(raw, req.headers.get(host.signatureHeader), process.env.WEBHOOK_SECRET)) return reply(401, "bad signature");

  let payload: unknown;
  try {
    payload = JSON.parse(raw);
  } catch {
    return reply(400, "bad json");
  }
  const read = host.readEvent(req.headers, payload);
  if (read.kind === "ignore") return reply(200, `ignored: ${read.reason}`);
  const { event } = read;

  // The bot's own comments come back through this hook. They are never commands.
  if (isBotComment(event.text)) return reply(200, "ignored: own comment");
  const word = commandWord();
  const command = parseCommand(event.text, word);
  if (!command) return reply(200, "ignored: not a command");
  if (!isAllowedRepo(event.ref)) return reply(200, "ignored: repository");

  after(async () => {
    const { ref } = event;
    const note = (text: string) => host.createSummary(ref, tagged(`**AI Code Review** ${text}`, "summary", host.hidesHtmlComments));
    try {
      // Only someone who can write to the repository may spend a review. If
      // the token cannot ask, being able to comment is taken as enough.
      if ((await host.canWrite(ref, event.actorId)) === false) {
        await note("only runs for people who can write to this repository.");
        return;
      }
      const providers = pickProviders(command.providers);
      if (!providers) {
        await note(`has no API key for that model. Try \`${word}\` on its own.`);
        return;
      }
      const r = await requestReview({ ref, providers: command.providers, requestedBy: event.actorName, command: word, deep: !!command.deep, post: true }, { canQueuePreview: false });
      const status = r.mode === "posted" ? r.outcome.status : r.mode;
      console.info(`ai-code-review: ${ref.host}:${ref.owner}/${ref.repo}#${ref.number} ${status} (asked in a comment${jobsEnabled() ? ", background job" : ""})`);
    } catch (err) {
      console.error("ai-code-review webhook:", err instanceof Error ? err.name : "unknown error");
    }
  });

  return reply(202, "reviewing");
}
