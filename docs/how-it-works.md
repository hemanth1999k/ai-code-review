# How it works

What happens, step by step, from the moment someone asks for a review to the comments landing on the pull request.

<p align="center"><img src="images/pipeline.png" alt="The review pipeline" width="860"></p>

## 1. Someone asks

Two entry points, the same pipeline behind both:

- **A comment** on the pull request: `/ai-review`, on a line of its own, optionally followed by words such as `deep`, `gemini`, `both` or `all`. GitHub or Bitbucket calls the app's webhook (`/api/webhooks/github` or `/api/webhooks/bitbucket`). The app checks the HMAC signature against `WEBHOOK_SECRET` before reading anything, ignores its own comments, checks the repository is in `REVIEW_REPOS`, and (where the token can ask) checks the commenter can write to the repository.
- **The web page**: a signed-in user pastes the link and presses **Review and post** or **Preview only** (`/api/run`).

If [background jobs](background-jobs.md) are configured, the request is queued and the response returns at once. Otherwise the review runs in the request.

## 2. The pull request is locked and read

`src/lib/publish.ts` → `beginPublish()`

- If another review of this pull request is still running (its "reading…" note is under 10 minutes old), this one stops: one review per pull request at a time.
- Otherwise the bot posts (or updates) its summary comment as a "reading this pull request at `abc123`…" note.
- It reads back every earlier comment. The bot's own comments carry a hidden tag, so it knows which findings it posted before and **which of them have replies**. Those replies are the team's answers.
- With a database, replies that turn a finding down ("intentional", "won't fix", "false positive", "handled in…") are stored as **dismissals** (see [database.md](database.md)).

## 3. What the models will see is chosen

`src/lib/engine/core.ts` → `collect()`

- The unified diff is parsed, and every line is numbered, so a model never has to count lines.
- Lock files, generated files, binaries and secret files are skipped.
- **Secret-looking values are redacted** (API keys, tokens, private keys, `password = "…"`) before anything leaves the server.
- The diff of every reviewable file is added first, then whole files, smallest first, while they fit the token budget (`MAX_INPUT_TOKENS`). Anything left out is listed, and the models are told about it.
- The team's **memory** for this repository is loaded: conventions, trusted helpers and approved rules, plus earlier dismissals that touch these files.

## 4. Triage plans the review

`src/lib/engine/orchestrate.ts` → `prepareReview()`

For pull requests with four or more reviewable files (`TRIAGE_MIN_FILES`), a cheap model looks at the file list and short excerpts and decides which specialists run and which files each should read. It can skip a specialist that has nothing to look at (a documentation-only change), but **it is never allowed to skip security on code**. If triage fails, every specialist reads everything.

Before any model is called, the **worst-case cost** of the whole plan is estimated. Over `MAX_COST_PER_REVIEW_USD`, the review is refused with the estimate.

## 5. Specialists review in parallel

`src/lib/engine/agents.ts` (the briefs) and `runAgentTask()`

| Agent | Looks for | May report |
|---|---|---|
| Security | Untrusted input reaching dangerous code: missing auth or ownership checks (IDOR), injection, XSS, CSRF, SSRF, path traversal, secrets, weak crypto, resource exhaustion, vulnerable dependencies | `security` |
| Correctness | Logic errors, broken contracts and callers, state and data bugs, missing regression tests | `correctness`, `testing` |
| Reliability | Races, failure handling, timeouts, leaks, N+1 queries, unbounded work | `reliability`, `performance` |
| Bloat | Code the change doesn't need; material violations of the codebase's own patterns | `bloat`, `maintainability` |

Each agent gets the same fenced material (the diff, whole files, the PR text, the team's memory) and its own instructions. Anything an agent reports outside its categories is dropped.

Every answer must be JSON matching a schema (`src/lib/engine/contract.ts`). An answer that doesn't parse gets one repair attempt.

**Deep review** gives the agents read-only lookups into the repository at the reviewed commit:

| Tool | Does |
|---|---|
| `list_files`, `search_code`, `read_file` | Browse and search the repository |
| `git_log`, `read_file_at` | Recent commits for a path, and a file as it was at an earlier commit |
| `check_dependency` | Known vulnerabilities for a package version (OSV.dev; security agent only) |

The repository is fetched once, in one request, up to `DEEP_MAX_CLONE_MB`. Lookups are budgeted, path-checked, never open secret files, and their results are redacted.

If several models were chosen (`/ai-review both`), every specialist runs once per model. Bloat runs once.

## 6. Findings are placed and merged

`placeFindings()` and `mergePlaced()`

- A finding becomes an inline comment only if it points at a line that **really changed**. If the model got the line number wrong but quoted the code exactly, the quote is used to find the line.
- Findings without a single line go to the summary.
- Two findings on the same line in the same category are one finding, credited to every agent that found it.

## 7. The verifier tries to prove them wrong

`verifyFindings()`

A strong model (by default the strongest available sibling, e.g. Claude Opus, or another provider when one is known strong; set `MODEL_VERIFIER` to choose) gets the code and the numbered findings and is told to **disprove** each one: is the quoted code really there, is the trigger reachable, is it already handled elsewhere, is the severity right? It answers `confirmed`, `refuted` or `uncertain` with a reason and its own severity.

- **Refuted** findings are dropped (and kept in history as refuted).
- Confirmed ones say so on the comment.
- **Repeats are merged.** The specialists work separately, so two of them can report one defect under different categories. The verifier sees every finding side by side and marks the repeats; they become one comment, credited to every agent that found it, with the worst severity among them. Two different problems on the same line stay separate.
- At most `VERIFY_MAX_FINDINGS` are checked, worst first.

## 8. Memory is applied, and the result is rendered

`finishReview()`

- Findings the team already answered on this pull request, or dismissed on earlier ones, are removed.
- The worst findings, confirmed first, become inline comments, up to `MAX_INLINE_COMMENTS`; the rest go to the summary table.
- The summary has the verdict, a count by severity, what the change does, a table of every issue, the review team and what each agent found, a bloat estimate, suggested tests, what the review couldn't check, and the commit, models, tokens and cost.
- Model text is never trusted in the output either: links, images, HTML and @-mentions are stripped.

## 9. It is posted

`postResult()`

- If new commits landed during the review, nothing is posted (line numbers may be wrong) and the summary says so.
- The bot's earlier findings are replaced, **except any with replies**, which stay in place.
- Each inline comment is pinned to the reviewed commit, then the summary is updated.
- With a database, the review and every finding are recorded. Earlier findings on this pull request that weren't raised again are marked **fixed**.

## Known limits

- Results vary between runs; the verifier cuts false alarms but can't make a model see what it missed.
- Without `deep`, agents only see the changed files.
- Search is plain text, not a code index.
- Dismissal detection is phrase based; an unusual phrasing isn't learned (the finding still isn't repeated on that pull request).
- Reviews run on demand, by design, not on every push.
