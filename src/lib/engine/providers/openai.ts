import OpenAI from "openai";

import { isEffort, OUT_OF_TURNS, ProviderError, schemaInstructions, type Completion, type CompletionRequest, type CompletionTools, type Effort, type ModelOptions, type Provider, type ProviderId } from "./types";

/**
 * Anything that speaks the OpenAI Chat Completions API. Two providers use it:
 *
 *   gpt     OpenAI itself.
 *           OPENAI_API_KEY, OPENAI_MODEL (default gpt-5.5), OPENAI_EFFORT
 *   compat  Any OpenAI-compatible endpoint: xAI, Mistral, DeepSeek, Groq,
 *           Together, OpenRouter, Azure OpenAI (…/openai/v1/), local Ollama.
 *           COMPAT_BASE_URL, COMPAT_API_KEY, COMPAT_MODEL (required),
 *           COMPAT_LABEL (shown in comments, default "Compatible model"),
 *           COMPAT_STRUCTURED = schema | object | none (default object):
 *             schema  strict json_schema, for endpoints that support it
 *             object  json_object mode, with the schema in the instructions
 *             none    plain text, with the schema in the instructions
 *           COMPAT_EFFORT sends reasoning_effort when set (only if the endpoint takes it).
 */
export const DEFAULT_OPENAI_MODEL = "gpt-5.5";
type Structured = "schema" | "object" | "none";

interface Config {
  id: ProviderId;
  label: string;
  apiKey: string;
  baseURL?: string;
  model: string;
  structured: Structured;
  /** Sent as reasoning_effort when present. */
  effort?: Effort;
  rebuild: (o: ModelOptions) => Provider;
}

function chatProvider(cfg: Config): Provider {
  const client = new OpenAI({ apiKey: cfg.apiKey, ...(cfg.baseURL ? { baseURL: cfg.baseURL } : {}) });
  const { label, model } = cfg;

  const format = (req: CompletionRequest): OpenAI.Chat.ChatCompletionCreateParams["response_format"] | undefined =>
    cfg.structured === "schema"
      ? { type: "json_schema", json_schema: { name: req.schema.name, strict: true, schema: req.schema.schema } }
      : cfg.structured === "object"
        ? { type: "json_object" }
        : undefined;
  const system = (req: CompletionRequest) => (cfg.structured === "schema" ? req.system : req.system + schemaInstructions(req.schema));
  const extra = (): Partial<OpenAI.Chat.ChatCompletionCreateParamsNonStreaming> => (cfg.effort ? { reasoning_effort: cfg.effort } : {});

  const check = (choice: OpenAI.Chat.ChatCompletion.Choice | undefined) => {
    if (choice?.message.refusal) throw new ProviderError(`${label} declined to review this change.`, 422);
    if (choice?.finish_reason === "length") throw new ProviderError(`${label} ran out of room before finishing. Try a smaller pull request.`, 422);
    if (choice?.finish_reason === "content_filter") throw new ProviderError(`${label}'s content filter stopped the answer.`, 422);
  };

  async function withTools(req: CompletionRequest, tools: CompletionTools): Promise<Completion> {
    const defs: OpenAI.Chat.ChatCompletionTool[] = tools.specs.map((t) => ({
      type: "function",
      function: { name: t.name, description: t.description, strict: cfg.structured === "schema", parameters: t.schema },
    }));
    const messages: OpenAI.Chat.ChatCompletionMessageParam[] = [
      { role: "system", content: system(req) },
      { role: "user", content: req.user },
    ];
    const total = { text: "", model, inputTokens: 0, outputTokens: 0, cacheReadTokens: 0 };

    for (let round = 0; ; round += 1) {
      const r = await client.chat.completions.create(
        { model, max_completion_tokens: req.maxOutputTokens, response_format: format(req), tools: defs, messages, ...extra() },
        { signal: req.signal },
      );
      total.model = r.model;
      total.inputTokens += r.usage?.prompt_tokens ?? 0;
      total.outputTokens += r.usage?.completion_tokens ?? 0;
      total.cacheReadTokens += r.usage?.prompt_tokens_details?.cached_tokens ?? 0;

      const choice = r.choices[0];
      check(choice);
      const asks = (choice?.message.tool_calls ?? []).filter((c) => c.type === "function");
      if (!choice || asks.length === 0) {
        total.text = choice?.message.content ?? "";
        return total;
      }
      if (round >= tools.maxRounds + 2) throw new ProviderError(`${label} kept looking things up and never finished.`, 502);

      messages.push(choice.message);
      const results = await Promise.all(
        asks.map(async (c) => {
          if (round >= tools.maxRounds) return { id: c.id, text: OUT_OF_TURNS };
          let input: unknown = null;
          try {
            input = JSON.parse(c.function.arguments);
          } catch {
            return { id: c.id, text: "The arguments were not valid JSON. Ask again." };
          }
          return { id: c.id, text: await tools.run(c.function.name, input) };
        }),
      );
      for (const x of results) messages.push({ role: "tool", tool_call_id: x.id, content: x.text });
    }
  }

  return {
    id: cfg.id,
    label,
    model,
    effort: cfg.effort,
    with: cfg.rebuild,
    async complete(req: CompletionRequest): Promise<Completion> {
      try {
        if (req.tools) return await withTools(req, req.tools);
        const r = await client.chat.completions.create(
          {
            model,
            max_completion_tokens: req.maxOutputTokens,
            response_format: format(req),
            messages: [
              { role: "system", content: system(req) },
              { role: "user", content: req.user },
            ],
            ...extra(),
          },
          { signal: req.signal },
        );
        const choice = r.choices[0];
        check(choice);
        return {
          text: choice?.message.content ?? "",
          model: r.model,
          inputTokens: r.usage?.prompt_tokens ?? 0,
          outputTokens: r.usage?.completion_tokens ?? 0,
          cacheReadTokens: r.usage?.prompt_tokens_details?.cached_tokens ?? 0,
        };
      } catch (err) {
        if (err instanceof ProviderError) throw err;
        if (err instanceof OpenAI.AuthenticationError) throw new ProviderError(`${label} rejected the API key.`, 503);
        if (err instanceof OpenAI.PermissionDeniedError) throw new ProviderError(`The ${label} key isn't allowed to use that model.`, 503);
        if (err instanceof OpenAI.NotFoundError) throw new ProviderError(`${label} does not know the model "${model}".`, 503);
        if (err instanceof OpenAI.RateLimitError) throw new ProviderError(`${label} is rate limiting requests, or the account is out of credit.`, 429);
        if (err instanceof OpenAI.BadRequestError) throw new ProviderError(`${label} rejected the request. The change may be too large, or the endpoint may not support this request shape.`, 422);
        if (err instanceof OpenAI.APIConnectionError) throw new ProviderError(`Could not reach ${label}. Try again.`, 504);
        if (err instanceof OpenAI.APIError) throw new ProviderError(`${label} answered with an error (${err.status ?? "unknown"}).`, 502);
        throw err;
      }
    },
  };
}

/** OpenAI's reasoning models take effort; others would reject it. */
const takesEffort = (model: string) => /^(gpt-5|o\d)/i.test(model);

export function openaiProvider(env: Record<string, string | undefined> = process.env, opts: ModelOptions = {}): Provider | null {
  const apiKey = env.OPENAI_API_KEY;
  if (!apiKey) return null;
  const model = opts.model?.trim() || env.OPENAI_MODEL?.trim() || DEFAULT_OPENAI_MODEL;
  const effort = opts.effort ?? (isEffort(env.OPENAI_EFFORT) ? env.OPENAI_EFFORT : undefined);
  return chatProvider({
    id: "gpt",
    label: "ChatGPT",
    apiKey,
    baseURL: env.OPENAI_BASE_URL || undefined,
    model,
    structured: "schema",
    effort: effort && takesEffort(model) ? effort : undefined,
    rebuild: (o) => openaiProvider(env, { model: o.model ?? model, effort: o.effort ?? effort }) as Provider,
  });
}

export function compatProvider(env: Record<string, string | undefined> = process.env, opts: ModelOptions = {}): Provider | null {
  const baseURL = env.COMPAT_BASE_URL?.trim();
  const model = opts.model?.trim() || env.COMPAT_MODEL?.trim();
  if (!baseURL || !model) return null;
  const structured: Structured = env.COMPAT_STRUCTURED === "schema" || env.COMPAT_STRUCTURED === "none" ? env.COMPAT_STRUCTURED : "object";
  // Only sent when someone asked for it: most compatible endpoints reject unknown fields.
  const effort = opts.effort && isEffort(env.COMPAT_EFFORT) ? opts.effort : isEffort(env.COMPAT_EFFORT) ? env.COMPAT_EFFORT : undefined;
  return chatProvider({
    id: "compat",
    label: env.COMPAT_LABEL?.trim() || "Compatible model",
    // Local servers such as Ollama need no key, but the SDK wants a string.
    apiKey: env.COMPAT_API_KEY?.trim() || "none",
    baseURL,
    model,
    structured,
    effort,
    rebuild: (o) => compatProvider(env, { model: o.model ?? model, effort: o.effort ?? effort }) as Provider,
  });
}
