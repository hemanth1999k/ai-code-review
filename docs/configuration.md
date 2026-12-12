# Configuration

Every setting is an environment variable. The guided setup writes the same names to `.data/settings.json` (a value saved there wins over the environment). `.env.example` lists them all, grouped and commented.

## Required

| Variable | Purpose |
|---|---|
| `REVIEW_REPOS` | Repositories the app may touch, comma separated: `github:owner/repo`, `bitbucket:workspace/repo` |
| `GITHUB_TOKEN` and/or `BITBUCKET_TOKEN` | Host credentials ([setup.md](setup.md#tokens)) |
| One model key | `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `GEMINI_API_KEY`, or `COMPAT_BASE_URL` + `COMPAT_MODEL` |
| `ADMIN_PASSWORD`, `SESSION_SECRET` | Web sign-in (`openssl rand -hex 32` for the secret). Optional `REVIEWER_PASSWORD` for people who may run reviews but not change settings |

## Models

| Variable | Purpose | Default |
|---|---|---|
| `AI_PROVIDER` | Default provider(s): `claude`, `gpt`, `gemini`, `compat`, a comma list, `both`, `all` | first with a key |
| `ANTHROPIC_MODEL`, `ANTHROPIC_EFFORT` | Claude model and effort | `claude-sonnet-5-5`, `medium` |
| `OPENAI_MODEL`, `OPENAI_EFFORT` | OpenAI model and effort | `gpt-5.5` |
| `GEMINI_MODEL`, `GEMINI_EFFORT` | Gemini model and effort | `gemini-3.8-flash` |
| `COMPAT_*` | OpenAI-compatible endpoint ([models.md](models.md)) | — |
| `PRICE_<MODEL>` | Price per million tokens, `in/out` | built in for Claude |

## The review team

| Variable | Purpose | Default |
|---|---|---|
| `REVIEW_MODE` | `agents` (the team) or `classic` (one generalist) | `agents` |
| `AGENTS` | Which specialists run | `security,correctness,reliability,bloat` |
| `MODEL_<ROLE>`, `EFFORT_<ROLE>` | Model and effort for `TRIAGE`, `SECURITY`, `CORRECTNESS`, `RELIABILITY`, `BLOAT`, `VERIFIER` | see [models.md](models.md#a-model-per-role) |
| `TRIAGE`, `TRIAGE_MIN_FILES` | Triage on/off; minimum reviewable files before it runs | on, `4` |
| `VERIFY`, `VERIFY_MAX_FINDINGS` | Verifier on/off; most findings it checks | on, `25` |

## Limits

| Variable | Purpose | Default |
|---|---|---|
| `MAX_COST_PER_REVIEW_USD` | Refuse a review estimated above this | `2` |
| `MAX_INPUT_TOKENS`, `MAX_OUTPUT_TOKENS` | Size limits per model call | `75000`, `16000` |
| `MAX_INLINE_COMMENTS` | Inline comment cap; the rest go in the summary | `10` |
| `MIN_SEVERITY` | Lowest severity that gets its own comment: `medium` or `low` | `medium` |
| `LARGE_CHANGE_LINES` | Add a "consider splitting" note above this | `800` |

## Deep review

| Variable | Purpose | Default |
|---|---|---|
| `DEEP_MAX_CLONE_MB` | Largest repository copy | `60` |
| `DEEP_HISTORY_DEPTH` | Commits of history fetched (1 = latest only) | `50` |
| `DEEP_MAX_FILES` | Files read one by one when the repository couldn't be copied | `150` |
| `DEEP_MAX_LOOKUPS`, `DEEP_MAX_ROUNDS` | Lookups and turns per agent | `30` (12 without a copy), `10` |
| `AGENT_TIME_BUDGET_SECONDS` | Lookup time per agent | `170` |
| `DEPENDENCY_CHECK` | `off` disables OSV.dev lookups | on |

## History, jobs and the comment trigger

| Variable | Purpose |
|---|---|
| `DATABASE_URL` | Postgres for history and memory ([database.md](database.md)) |
| `INNGEST_EVENT_KEY`, `INNGEST_SIGNING_KEY`, `INNGEST_DEV`, `JOBS` | Background jobs ([background-jobs.md](background-jobs.md)) |
| `WEBHOOK_BASE_URL`, `WEBHOOK_SECRET` | The comment trigger: the deployed https origin and the webhook signing secret |
| `REVIEW_COMMAND` | The trigger word (default `/ai-review`) |
| `SETTINGS_FILE` | Where the setup page stores settings (default `.data/settings.json`) |
