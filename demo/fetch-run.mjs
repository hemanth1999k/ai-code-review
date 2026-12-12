// Pulls the real review off the demo pull request with the GitHub CLI and
// saves it as demo/assets/run.json, which the video renders. Nothing in the
// video's findings is invented: it is the text the bot actually posted.
//
//   node demo/fetch-run.mjs hemanth1999k/ai-code-review-demo 1
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const [repo = "hemanth1999k/ai-code-review-demo", number = "1"] = process.argv.slice(2);
if (!/^[\w.-]+\/[\w.-]+$/.test(repo) || !/^\d+$/.test(number)) throw new Error("usage: fetch-run.mjs owner/repo number");

const api = (p) => JSON.parse(execFileSync("gh", ["api", "--paginate", p], { encoding: "utf8", maxBuffer: 20 * 1024 * 1024 }));
const TAG = /\s*(?:<!-- ai-code-review:[^>]+-->|`ai-code-review:[^`]+`)\s*$/;
const isBot = (b) => TAG.test(b);
const clean = (b) => b.replace(TAG, "").trim();

const pr = api(`repos/${repo}/pulls/${number}`);
const files = api(`repos/${repo}/pulls/${number}/files`).map((f) => ({ path: f.filename, additions: f.additions, deletions: f.deletions, patch: f.patch ?? "" }));
const reviewComments = api(`repos/${repo}/pulls/${number}/comments`);
const issueComments = api(`repos/${repo}/issues/${number}/comments`);

const inline = reviewComments.filter((c) => isBot(c.body) && !c.in_reply_to_id).map((c) => ({
  id: c.id,
  path: c.path,
  line: c.line ?? c.original_line,
  body: clean(c.body),
  replies: reviewComments.filter((r) => r.in_reply_to_id === c.id).map((r) => ({ author: r.user.login, body: r.body })),
}));
const summary = issueComments.filter((c) => isBot(c.body)).map((c) => clean(c.body)).at(-1) ?? null;
if (!summary) throw new Error("No AI Code Review summary on that pull request yet. Run a review that posts first.");

const out = {
  source: "github",
  fetchedAt: new Date().toISOString(),
  repo,
  pr: { number: pr.number, title: pr.title, body: pr.body ?? "", author: pr.user.login, head: pr.head.ref, base: pr.base.ref, url: pr.html_url },
  files,
  inline,
  summary,
};
writeFileSync(path.join(here, "assets", "run.json"), JSON.stringify(out, null, 2));
console.log(`Saved ${inline.length} inline findings and the summary from ${repo}#${number} to demo/assets/run.json`);
