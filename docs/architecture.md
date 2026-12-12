# Architecture

```
comment or web form
  → src/app/api/webhooks/[host]/route.ts  |  src/app/api/run/route.ts
  → src/lib/jobs/review.ts         requestReview(): queue it (Inngest) or run it here
  → src/lib/publish.ts             beginPublish / postResult / postFailure: lock, replies, post
  → src/lib/engine/orchestrate.ts  prepareReview → runAgentTask (×n) → verifyFindings → finishReview
  → src/lib/hosts/*.ts             the only code that talks to GitHub or Bitbucket
  → src/lib/db/*.ts                the optional history and memory store
```

Every step of `orchestrate.ts` takes and returns plain data, so a job queue can run each one as its own durable step; `runAgents()` runs them all in one process.

## Code map

| Path | Job |
|---|---|
| `src/lib/engine/agents.ts` | The team: specialist briefs, triage and verifier prompts, model choice per role |
| `src/lib/engine/orchestrate.ts` | The pipeline |
| `src/lib/engine/core.ts` | What the models see (`collect`), `askJson` with repair, `mergePlaced` |
| `src/lib/engine/providers/` | Claude, OpenAI and compatible endpoints, Gemini |
| `src/lib/engine/repo-tools.ts`, `repo-snapshot.ts` | Deep-review lookups and the one-request repository copy |
| `src/lib/engine/contract.ts`, `schema.ts` | The JSON each role must return |
| `src/lib/engine/findings.ts`, `render.ts` | Placing findings on changed lines; the comment text |
| `src/lib/engine/diff.ts`, `skip.ts`, `redact.ts`, `cost.ts` | Diff parsing, skip rules, redaction, prices and the cap |
| `src/lib/publish.ts` | Posting, the bot's comment tags, replies as memory |
| `src/lib/db/` | Tables and memory logic |
| `src/lib/jobs/review.ts`, `src/app/api/inngest/` | Background steps |
| `src/lib/settings.ts`, `src/lib/setup/` | The settings store and the guided setup's live checks |
| `src/app/`, `src/components/` | Pages: review, setup, history, memory, repositories, guide |
| `eval/` | The evaluation harness |
| `demo/` | Scripts that record and render the demo video |
| `test/` | Unit tests (`pnpm test`) |

## Adding a code host

Implement `CodeHost` (`src/lib/hosts/types.ts`) in a new file, register it in `src/lib/hosts/index.ts`, add its link pattern to `src/lib/pr-url.ts`, add the id to `HostId`, and allow its clone address in `src/lib/engine/repo-snapshot.ts`. Nothing else in the engine changes.

## Adding a model provider

See [models.md](models.md#adding-a-provider).
