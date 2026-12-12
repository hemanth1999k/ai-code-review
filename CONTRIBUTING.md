# Contributing

Thanks for your interest. Issues and pull requests are welcome.

## Getting started

```bash
pnpm install
pnpm dev          # http://localhost:3000
pnpm test         # unit tests
pnpm typecheck
```

Read [docs/how-it-works.md](docs/how-it-works.md) and [docs/architecture.md](docs/architecture.md) first: they explain every step of a review and where its code lives.

## Before opening a pull request

- `pnpm typecheck` and `pnpm test` pass.
- New behaviour has a test. Engine tests use fake models and in-memory fixtures (`eval/fake-model.ts`, `eval/fixture-host.ts`), so they never call a real API.
- If you change prompts or the pipeline, run the eval (`EVAL_FAKE=1 pnpm eval` at least; `pnpm eval` with real models if you can) and include the numbers.
- Never commit keys, tokens, `.env*` files or `.data/`.

## Good first contributions

- More labelled pull requests in `eval/fixtures.ts`, especially real-world ones.
- A new code host (GitLab, Azure DevOps): see "Adding a code host" in the architecture doc.
- A new model provider: see "Adding a provider" in the models doc.
