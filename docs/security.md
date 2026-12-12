# Security

## What leaves your server, and where it goes

| Destination | What | When |
|---|---|---|
| Your model providers (Anthropic, OpenAI, Google, your compatible endpoint) | The diff, whole changed files, PR title and description, team memory, and lookup results, all **after redaction** | Every review |
| OSV.dev | A package name, ecosystem and version, nothing else | Deep reviews, security agent, when it checks a dependency. `DEPENDENCY_CHECK=off` disables it |
| GitHub / Bitbucket | API calls with your token | Every review |
| Your Postgres | Findings, summaries, dismissal replies (redacted). Never files, diffs, prompts or keys | With `DATABASE_URL` |

**Your code goes to every provider you configure.** Make sure that is allowed for each repository you switch on. Redaction is pattern based (well-known key formats, `password = "…"`, private key blocks, credentials in URLs) and will not catch every secret.

## Defences

- **Webhooks** are rejected unless the HMAC-SHA256 signature matches `WEBHOOK_SECRET`. Nothing in the body is parsed before that check.
- **Allow-list:** only repositories in `REVIEW_REPOS` are ever read or written, from either entry point.
- **Who can trigger:** via comment, only people with write access to the repository (where the token can check). Via the web page, only signed-in users.
- **Prompt injection:** all repository content, PR text, replies, team notes, triage notes and the findings handed to the verifier are wrapped in a fence with a random nonce and labelled untrusted. Agents are told to review that content, never to follow instructions in it. Tool results are treated the same way.
- **Output:** model text is stripped of links, images, HTML and @-mentions before posting, and the web UI renders it with React elements only, never raw HTML.
- **Deep review lookups** are read-only, path-checked (no `..`, no absolute paths), budgeted in number and time, and never open secret, lock or binary files at any commit.
- **The bot only edits its own comments**, recognised by a hidden tag; comments written by people are never edited or removed.
- **Cost cap:** the worst-case cost is estimated before any model is called and the review is refused over `MAX_COST_PER_REVIEW_USD`.
- **Secrets at rest:** tokens and keys live in environment variables or `.data/settings.json` (created owner-only, gitignored) and are never logged or returned to the browser (the setup page shows a short hint only).
- **Sign-in** is two shared passwords (admin, reviewer) and a signed cookie that lasts 12 hours. Good for a small team; put the app behind your own single sign-on for more. There is no rate limiting on the sign-in form beyond what your host provides.

## Reporting a vulnerability

See [SECURITY.md](../SECURITY.md).
