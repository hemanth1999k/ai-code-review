<h1 align="center">AI Code Review</h1>

<p align="center"><b>An open-source team of AI agents that reviews your pull requests, with the model you choose.</b></p>

<p align="center">
  <a href="https://github.com/hemanth1999k/ai-code-review/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/hemanth1999k/ai-code-review/actions/workflows/ci.yml/badge.svg"></a>
  <a href="LICENSE"><img alt="MIT license" src="https://img.shields.io/badge/license-MIT-blue.svg"></a>
  <img alt="GitHub and Bitbucket" src="https://img.shields.io/badge/hosts-GitHub%20%7C%20Bitbucket-black.svg">
  <img alt="Claude, ChatGPT, Gemini, OpenAI-compatible" src="https://img.shields.io/badge/models-Claude%20%7C%20ChatGPT%20%7C%20Gemini%20%7C%20any%20OpenAI--compatible-6e56cf.svg">
</p>

<p align="center"><img src="docs/images/hero.png" alt="AI Code Review: specialist agents review a pull request, a verifier tries to disprove each finding, and what survives is posted on the changed lines" width="900"></p>

Comment `/ai-review` on a GitHub or Bitbucket pull request, or paste its link into the web page. A triage step plans the review, four specialist agents review it in parallel, a verifier tries to prove every serious finding wrong, and what survives is posted as comments on the changed lines plus one summary.

Self-hosted. MIT licensed. Works with Claude, ChatGPT, Gemini, or any OpenAI-compatible endpoint (xAI, Mistral, DeepSeek, Groq, OpenRouter, Azure OpenAI, a local Ollama).

## See it work

A real review of a real pull request with three deliberate security bugs, from the web app to the comments on GitHub. [▶ Watch the full 1:44 demo](https://github.com/hemanth1999k/ai-code-review/releases/latest) (with narration).

<p align="center"><img src="docs/images/demo-run.gif" alt="The web app: paste a pull request link, turn on deep review, press Review and post; the agents work and the verifier confirms five findings" width="860"></p>

<p align="center"><img src="docs/images/demo-github.gif" alt="On GitHub: each finding opens on its changed line with the problem, impact, exploit and fix" width="860"></p>

---

## What it does

<p align="center"><img src="docs/images/pipeline.png" alt="Ask, triage, four specialists in parallel, verifier, team memory, then comments on the pull request" width="900"></p>

- **Specialist agents.** Security, correctness, reliability/performance and bloat each get their own brief and may only report their own kind of problem. The security agent traces untrusted input to dangerous code and reports a CWE and an exploit scenario.
- **A verifier.** A strong model checks every Medium-or-worse finding against the code and drops the ones it can refute, so false alarms don't reach your pull request.
- **Memory.** Reply "by design" or "handled in middleware" under a finding and it is not raised again: on that pull request, and (with a database) on every later one. Repeated dismissals become proposed rules an admin approves.
- **Deep review.** `/ai-review deep` lets the agents search the whole repository, read its recent git history, and look up newly added dependencies for known vulnerabilities.
- **Any model.** Pick per review (`/ai-review gemini`), run several side by side (`/ai-review all`), or set a model per role (`MODEL_SECURITY=claude:claude-opus-5-5`).
- **Safe by default.** Runs only when asked, refuses a review whose estimated cost is over your cap, hides secret-looking values before anything is sent to a model, treats all code and PR text as untrusted input, and only ever edits its own comments.

## On the pull request

Every finding lands on the line it's about, with the problem, the impact, an exploit for security issues, the fix, the CWE, which agent found it and what the verifier said. One summary comment has the verdict, every issue in a table, the review team, and the cost.

<p align="center"><img src="docs/images/pr-comment.png" alt="A finding as an inline comment on GitHub" width="900"></p>

<p align="center"><img src="docs/images/github-summary.png" alt="The summary comment on GitHub: issues table and review team" width="900"></p>

## The web app

Paste a link, pick the models, and review, or preview without posting anything. The same page shows the review team, what each agent found, and what it cost.

<p align="center"><img src="docs/images/app-review.png" alt="The web app after a review: the summary with its verdict and severity counts" width="900"></p>

<p align="center"><img src="docs/images/app-team.png" alt="The review team in the web app: each agent's model and findings, and the verifier's verdicts" width="900"></p>

## Memory: say "by design" once

<p align="center"><img src="docs/images/memory.png" alt="A teammate replies 'by design' under a finding; the next review leaves it alone and says so" width="900"></p>

## Your model, your keys, your server

<p align="center"><img src="docs/images/any-model.png" alt="Any provider per review or per role, and a five-minute self-hosted setup" width="900"></p>

## Quick start

Requires Node 20+ and pnpm 10+.

```bash
git clone https://github.com/hemanth1999k/ai-code-review.git
cd ai-code-review
pnpm install
pnpm dev
```

Open <http://localhost:3000>. The guided setup takes about five minutes: an admin password, a GitHub or Bitbucket token (checked live against the repositories you list), a model key (checked against the provider), your cost cap, and a first review you can preview without posting anything.

Prefer configuring by hand? `cp .env.example .env.local` and fill it in. The minimum is `REVIEW_REPOS`, one host token, one model key, `ADMIN_PASSWORD` and `SESSION_SECRET`.

Full walkthrough: **[docs/setup.md](docs/setup.md)**.

## How to ask for a review

| On the pull request | Does |
|---|---|
| `/ai-review` | Review with the default model |
| `/ai-review deep` | Also search the repository, its history and its dependencies |
| `/ai-review claude` · `gpt` · `gemini` · `compat` | Pick the provider |
| `/ai-review both` · `all` | Several providers side by side, merged into one review |

Or paste the pull request link on the web page and press **Review and post** (or **Preview only**, which posts nothing).

## Documentation

| | |
|---|---|
| [How it works](docs/how-it-works.md) | Every step of a review, from the comment to the posted findings |
| [Setup and deployment](docs/setup.md) | Local, Vercel, tokens and webhooks for GitHub and Bitbucket |
| [Models and providers](docs/models.md) | Claude, ChatGPT, Gemini, compatible endpoints; a model per agent role |
| [Database and memory](docs/database.md) | What is stored, the tables, how dismissals and rules work |
| [Background jobs](docs/background-jobs.md) | Running each agent as a durable step with Inngest |
| [Configuration](docs/configuration.md) | Every setting, with defaults |
| [Security](docs/security.md) | What is sent where, prompt-injection defences, permissions |
| [Evaluation](docs/evaluation.md) | Measuring precision and recall on labelled pull requests |
| [Architecture](docs/architecture.md) | The code map, and how to add a host or a provider |

## Status

This is an early release. The pipeline is covered by 123 unit tests, and the full flow has been run end to end against real GitHub pull requests with Claude models. The GitHub adapter is newer than the Bitbucket one; Gemini and OpenAI-compatible adapters are tested with mocks only so far. Quality claims need numbers: the [evaluation harness](docs/evaluation.md) is included so you can measure it on your own code.

## Contributing

Issues and pull requests are welcome. See [CONTRIBUTING.md](CONTRIBUTING.md). Report security problems privately, as described in [SECURITY.md](SECURITY.md).

## License

[MIT](LICENSE) © Hemanth Dhanasekaran
