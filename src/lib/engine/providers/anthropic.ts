import Anthropic from "@anthropic-ai/sdk";

import { isEffort, OUT_OF_TURNS, ProviderError, type Completion, type CompletionRequest, type CompletionTools, type Effort, type ModelOptions, type Provider } from "./types";

/**
 * Claude. Streams every request so a long review cannot hit an HTTP timeout,
 * asks for schema-checked JSON, and leaves adaptive thinking on (it cannot be
 * turned off on current models; effort is the dial).
 *
 * ANTHROPIC_MODEL   defaults to claude-sonnet-5-5
 * ANTHROPIC_EFFORT  low | medium | high | xhigh | max, defaults to medium.
 *                   Always sent explicitly: Opus 5.5 defaults to medium,
 *                   Sonnet 5.5 to high, so leaving it out would drift by model.
 */
export const DEFAULT_ANTHROPIC_MODEL = "claude-sonnet-5-5";
const EFFORT_ORDER: Effort[] = ["low", "medium", "high", "xhigh", "max"];

export function anthropicProvider(env: Record<string, string | undefined> = process.env, opts: ModelOptions = {}): Provider | null {
  const apiKey = env.ANTHROPIC_API_KEY;
  if (!apiKey) return null;
  const model = opts.model?.trim() || env.ANTHROPIC_MODEL?.trim() || DEFAULT_ANTHROPIC_MODEL;
  const effort: Effort = opts.effort ?? (isEffort(env.ANTHROPIC_EFFORT) ? env.ANTHROPIC_EFFORT : "medium");
  const client = new Anthropic({ apiKey, ...(env.ANTHROPIC_BASE_URL ? { baseURL: env.ANTHROPIC_BASE_URL } : {}) });

  const usageOf = (u: Anthropic.Beta.BetaUsage) => ({
    inputTokens: u.input_tokens + (u.cache_creation_input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0),
    outputTokens: u.output_tokens,
    cacheReadTokens: u.cache_read_input_tokens ?? 0,
    cacheWriteTokens: u.cache_creation_input_tokens ?? 0,
  });

  const stopCheck = (message: Anthropic.Beta.BetaMessage) => {
    if (message.stop_reason === "refusal") throw new ProviderError("Claude declined to review this change.", 422);
    if (message.stop_reason === "max_tokens") throw new ProviderError("Claude ran out of room before finishing. Try a smaller pull request.", 422);
  };

  /**
   * Claude may look things up, several at a time, before it answers. Each round
   * resends the conversation, so the whole prefix is cached and re-read at a
   * fraction of the price. No fallback model here: a turn that switched models
   * part-way could not be replayed as it is.
   */
  async function withTools(req: CompletionRequest, tools: CompletionTools): Promise<Completion> {
    const defs: Anthropic.Beta.BetaTool[] = tools.specs.map((t) => ({
      name: t.name,
      description: t.description,
      strict: true,
      input_schema: t.schema as Anthropic.Beta.BetaTool.InputSchema,
    }));
    const messages: Anthropic.Beta.BetaMessageParam[] = [{ role: "user", content: req.user }];
    const total = { text: "", model, inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 };
    // Following leads across files takes more thought than reading a diff: never below high here.
    const deepEffort: Effort = EFFORT_ORDER.indexOf(effort) < EFFORT_ORDER.indexOf("high") ? "high" : effort;

    for (let round = 0; ; round += 1) {
      const stream = client.beta.messages.stream(
        {
          model,
          max_tokens: req.maxOutputTokens,
          thinking: { type: "adaptive" },
          output_config: { effort: deepEffort, format: { type: "json_schema", schema: req.schema.schema } },
          cache_control: { type: "ephemeral" },
          system: [{ type: "text", text: req.system, cache_control: { type: "ephemeral" } }],
          tools: defs,
          messages,
        },
        { signal: req.signal },
      );
      const message = await stream.finalMessage();
      const u = usageOf(message.usage);
      total.model = message.model;
      total.inputTokens += u.inputTokens;
      total.outputTokens += u.outputTokens;
      total.cacheReadTokens += u.cacheReadTokens;
      total.cacheWriteTokens += u.cacheWriteTokens;

      // Checked before any lookup runs: a refusal or a cut-off can leave a half-written request.
      stopCheck(message);

      const asks = message.content.filter((b): b is Anthropic.Beta.BetaToolUseBlock => b.type === "tool_use");
      if (asks.length === 0) {
        total.text = message.content.map((b) => (b.type === "text" ? b.text : "")).join("");
        return total;
      }
      // The lookups themselves stop answering once their budget is spent; this is the backstop.
      if (round >= tools.maxRounds + 2) throw new ProviderError("Claude kept looking things up and never finished.", 502);

      // The whole turn goes back unchanged, thinking included, then every result in one message.
      messages.push({ role: "assistant", content: message.content as Anthropic.Beta.BetaContentBlockParam[] });
      const results = await Promise.all(
        asks.map(async (a): Promise<Anthropic.Beta.BetaToolResultBlockParam> => ({ type: "tool_result", tool_use_id: a.id, content: round >= tools.maxRounds ? OUT_OF_TURNS : await tools.run(a.name, a.input) })),
      );
      messages.push({ role: "user", content: results });
    }
  }

  return {
    id: "claude",
    label: "Claude",
    model,
    effort,
    with: (o) => anthropicProvider(env, { model: o.model ?? model, effort: o.effort ?? effort }) as Provider,
    async complete(req: CompletionRequest): Promise<Completion> {
      try {
        if (req.tools) return await withTools(req, req.tools);
        const stream = client.beta.messages.stream(
          {
            model,
            max_tokens: req.maxOutputTokens,
            // If a safety classifier declines the request, the API retries it on a
            // fallback model inside the same call instead of failing the review.
            betas: ["server-side-fallback-2026-07-01"],
            fallbacks: "default",
            thinking: { type: "adaptive" },
            output_config: { effort, format: { type: "json_schema", schema: req.schema.schema } },
            // The instructions never change between reviews, so they are cached.
            system: [{ type: "text", text: req.system, cache_control: { type: "ephemeral" } }],
            messages: [{ role: "user", content: req.user }],
          },
          { signal: req.signal },
        );
        const message = await stream.finalMessage();
        stopCheck(message);
        return { text: message.content.map((b) => (b.type === "text" ? b.text : "")).join(""), model: message.model, ...usageOf(message.usage) };
      } catch (err) {
        if (err instanceof ProviderError) throw err;
        if (err instanceof Anthropic.AuthenticationError) throw new ProviderError("Claude rejected the API key.", 503);
        if (err instanceof Anthropic.PermissionDeniedError) throw new ProviderError("The Claude key isn't allowed to use that model.", 503);
        if (err instanceof Anthropic.NotFoundError) throw new ProviderError(`Claude does not know the model "${model}".`, 503);
        if (err instanceof Anthropic.RateLimitError) throw new ProviderError("Claude is rate limiting requests. Try again in a minute.", 429);
        if (err instanceof Anthropic.BadRequestError) throw new ProviderError("Claude rejected the request. The change may be too large to review in one go.", 422);
        if (err instanceof Anthropic.APIConnectionError) throw new ProviderError("Could not reach Claude. Try again.", 504);
        if (err instanceof Anthropic.APIError) throw new ProviderError(`Claude answered with an error (${err.status ?? "unknown"}).`, 502);
        throw err;
      }
    },
  };
}
