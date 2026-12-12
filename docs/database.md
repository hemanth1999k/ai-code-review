# Database and memory

The database is **optional**. Without it the app works, and the pull request itself is the memory (a replied-to finding isn't raised again on that pull request). With it you get review history, cross-pull-request memory, and team notes.

<p align="center"><img src="images/memory.png" alt="Memory: a 'by design' reply is remembered" width="860"></p>

## Turn it on

1. Create any Postgres database: Neon, Supabase, Vercel Postgres, RDS, or local (`docker run -e POSTGRES_PASSWORD=pw -p 5432:5432 postgres`).
2. Set `DATABASE_URL=postgres://user:password@host:5432/dbname` (in the setup page or the environment).
3. Restart if your host reads settings from the environment. Tables are **created automatically** on first use (`CREATE TABLE IF NOT EXISTS`); there is no migration step.

Code: `src/lib/db/` — `schema.ts` (tables, and the SQL that creates them), `history.ts` (all the logic), `index.ts` (the connection). Tests run the same SQL against an in-memory Postgres (PGlite).

## What is stored

| Stored | Never stored |
|---|---|
| Which reviews ran, by whom, status, models, tokens, cost, duration | Whole files |
| The summary as posted | Diffs |
| Each finding: file, line, category, severity, CWE, title, problem, fix, a short quote of the code (redacted), who found it, the verifier's verdict | Prompts |
| Dismissal replies (redacted), and the team's notes | API keys or tokens |

## Tables

**`acr_reviews`** — one row per review.
`id, repo, pr, head, title, url, requested_by, status (queued|running|posted|previewed|failed|busy|stale), deep, models, cost_usd, input_tokens, output_tokens, seconds, summary, team (JSON: agents and verifier), result (JSON: for background previews), error, job_id, created_at, finished_at`

**`acr_findings`** — every finding of every review.
`id, review_id → acr_reviews, repo, pr, fingerprint, file, line, category, severity, cwe, title, problem, fix, evidence, found_by, verdict (confirmed|refuted|uncertain), verdict_reason, placement (inline|summary|minor|refuted), status (open|dismissed|fixed|refuted), created_at`

**`acr_dismissals`** — findings the team turned down. Unique per `(repo, fingerprint)`.
`id, repo, fingerprint, file, category, title, reason, dismissed_by, pr, created_at`

**`acr_memory`** — notes given to every reviewer of a repository.
`id, repo, kind (convention|trusted_helper|rule), text, source (manual|auto), enabled, pattern, created_at, updated_at`

A finding's **fingerprint** is `file | category | normalised title`. It has no line number, so it survives line shifts between commits.

## How memory works, step by step

1. **A reply is read.** On every review, the bot reads replies under its earlier findings.
2. **Is it a dismissal?** A reply counts when it reads like one: "intentional", "by design", "won't fix", "false positive", "not an issue", "already handled / validated / sanitised", "handled in…", "accepted risk"… Replies like "fixed, thanks" or "good catch" don't count.
3. **It is stored** in `acr_dismissals` with the reason, and earlier records of that finding on the pull request are marked `dismissed`.
4. **Next review, any pull request:** dismissals for the files being changed are loaded. Their reasons are shown to the agents as team memory, and any finding with the same fingerprint is removed before posting.
5. **Rules are proposed.** When the same kind of finding (category and title) is dismissed on **three or more** pull requests, a rule is added to `acr_memory` **switched off**. An admin approves or discards it on the **Memory** page.
6. **Team notes.** Admins add conventions ("all `/api/admin` routes are protected by `middleware.ts`"), trusted helpers and rules per repository on the **Memory** page. Enabled notes are given to every agent (capped at about 2,000 tokens), fenced as untrusted data.
7. **Fixed tracking.** When a review is posted, earlier open findings on the same pull request that this review didn't raise again are marked `fixed`.

Admins can forget a dismissal on the Memory page so that finding may be raised again.

## Pages

- **/history** (anyone signed in): every review, its status, models and cost; each review's findings with the verifier's verdicts; totals.
- **/memory** (admins): add, approve, switch off and remove notes; forget dismissals.

If a database error happens during a review, it is logged and the review carries on: memory never blocks a review.
