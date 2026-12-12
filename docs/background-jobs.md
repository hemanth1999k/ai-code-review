# Background jobs

A review with four specialists and a verifier can take a few minutes. Serverless functions shouldn't hold a request open that long, so the app can hand reviews to [Inngest](https://www.inngest.com) and run each step as its own durable function call.

## Turn it on

- **Production:** set `INNGEST_EVENT_KEY` and `INNGEST_SIGNING_KEY` (from the Inngest dashboard, or install the Inngest integration on Vercel). Inngest calls `/api/inngest`, signing each request.
- **Locally:** run `npx inngest-cli@latest dev`, set `INNGEST_DEV=1`, and start the app.
- `JOBS=off` forces reviews to run in the request even when Inngest is configured.

## What happens

The webhook and the web page only **queue** the review (`requestReview()` in `src/lib/jobs/review.ts`) and return immediately. Inngest then runs:

| Step | Does |
|---|---|
| `start` | Lock the pull request and post the "reading…" note |
| `remember-replies` | Store dismissals from replies |
| `running` | Mark the history record as running |
| `prepare` | Fetch the pull request, choose the material, load memory, triage, check the cost cap |
| `agent-<role>-<n>` | One step per specialist and model, **in parallel** |
| `verify` | The verifier |
| `finish` | Merge, render, post, record |

Each step gets the host's full function time, a failed step is retried on its own (up to 2 times) without re-running the others, and nothing is lost if a machine goes away. One review per pull request runs at a time (an Inngest concurrency key plus the "reading…" note).

The web page follows a queued review by polling `/api/reviews/<id>`. A **preview** in the background needs the [database](database.md) to hand the result back; without one, previews run in the request.
