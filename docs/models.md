# Models and providers

<p align="center"><img src="images/any-model.png" alt="Any provider, per review or per role" width="860"></p>

## Providers

Set a key for one or more. Each is used only when it has a key.

| Provider | Settings | Notes |
|---|---|---|
| **Claude** (Anthropic) | `ANTHROPIC_API_KEY`, `ANTHROPIC_MODEL` (default `claude-sonnet-5-5`), `ANTHROPIC_EFFORT` | Adaptive thinking, schema-checked JSON, prompt caching; effort is always sent explicitly |
| **ChatGPT** (OpenAI) | `OPENAI_API_KEY`, `OPENAI_MODEL` (default `gpt-5.5`), `OPENAI_EFFORT` | Strict JSON schema; reasoning effort sent only to reasoning models |
| **Gemini** (Google) | `GEMINI_API_KEY`, `GEMINI_MODEL`, `GEMINI_EFFORT` | Set `GEMINI_MODEL` to the model you want |
| **OpenAI-compatible** | `COMPAT_BASE_URL`, `COMPAT_MODEL`, `COMPAT_API_KEY`, `COMPAT_LABEL`, `COMPAT_STRUCTURED` | xAI, Mistral, DeepSeek, Groq, Together, OpenRouter, Azure OpenAI (`…/openai/v1/`), a local Ollama (`http://localhost:11434/v1`). `COMPAT_STRUCTURED` is `object` (JSON mode, default), `schema` (strict) or `none` |

Every answer is checked against the same schema regardless of provider, with one repair attempt.

**Prices.** Claude prices are built in. For other models set `PRICE_<MODEL>=in/out` (dollars per million tokens, model id upper-cased with non-alphanumerics as `_`), e.g. `PRICE_GPT_5_5=1.5/12`. Without a price, cost shows as unknown and the cap cannot count that model.

## Picking a model per review

- `AI_PROVIDER` is the default: a provider, a comma list (`claude,gemini`), `both` (Claude and ChatGPT) or `all`.
- On a pull request: `/ai-review gemini`, `/ai-review both`, `/ai-review all`.
- On the web page: toggle the provider chips.

With several providers, every specialist runs once per provider and the findings are merged, credited to whoever found them.

## A model per role

| Role | Default |
|---|---|
| Specialists | The picked model |
| Triage, bloat | A cheaper sibling where known (Claude: `claude-haiku-5-5`), otherwise the picked model at low effort |
| Verifier | A strong model first, a different provider second: a known strong model from a provider the finders didn't use; else the finders' strongest sibling (e.g. `claude-opus-5-5`); else another provider's model; always at high effort |

Override any of them:

```bash
MODEL_SECURITY=claude:claude-opus-5-5
MODEL_CORRECTNESS=openai:gpt-5.5
MODEL_RELIABILITY=gemini:gemini-3.8-flash
MODEL_BLOAT=compat:mistral-small-latest
MODEL_TRIAGE=claude:claude-haiku-5-5
MODEL_VERIFIER=claude:claude-opus-5-5
EFFORT_SECURITY=high      # low | medium | high | xhigh | max
```

Other switches: `AGENTS=security,correctness` limits the team, `VERIFY=off` posts unverified, `TRIAGE=off` skips triage, `REVIEW_MODE=classic` uses a single generalist reviewer (the pre-agents behaviour, useful as an eval baseline).

## Adding a provider

Write a factory that returns a `Provider` (`src/lib/engine/providers/types.ts`): JSON output, a tool-use loop for `CompletionTools`, token usage, typed errors as `ProviderError`, and `with()` to swap model or effort. Add its id to `PROVIDER_IDS` and register it in `src/lib/engine/providers/index.ts`.
