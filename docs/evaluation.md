# Evaluation

"Finds real bugs and doesn't cry wolf" is a claim that needs numbers. The `eval/` folder measures it.

## What's in it

- **`eval/fixtures.ts`** — labelled pull requests: each has the files it changes (before and after) and the defects a good reviewer should find, or none for a clean change. The starter set covers IDOR, SQL injection, path traversal, SSRF, a missing admin check, a timing-unsafe comparison, a hardcoded key, XSS, an off-by-one, a race, an N+1 query, a broken caller, and three clean changes.
- **`eval/fixture-host.ts`** — a code host built from a fixture, so the real pipeline runs end to end with no network.
- **`eval/score.ts`** — a reported finding (inline or summary) is a true positive when it's in the expected file, in a compatible area, and points at the expected line. Everything else reported is a false positive; everything expected and missed is a false negative.

## Run it

```bash
EVAL_FAKE=1 pnpm eval    # a scripted model: free, checks the harness only
pnpm eval                # your configured models: costs money
```

Options: `EVAL_MODES=classic,agents` (the single-reviewer baseline vs the team), `EVAL_PROVIDERS=claude,gpt`, `EVAL_DEEP=1`, `EVAL_ONLY=idor-invoice,sqli-search`.

It prints precision, recall, F1 and cost per mode and writes the details to `eval/results/`.

## Make it trustworthy

The starter set is small. Grow it to **25–40 cases**, ideally real pull requests from your own repositories where you know what was wrong (and some where nothing was). Run each mode more than once: model output varies between runs. Small differences on a small set mean little.
