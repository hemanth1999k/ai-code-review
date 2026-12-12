import { ApiError, GoogleGenAI, ThinkingLevel, type Content, type GenerateContentConfig, type GenerateContentResponse } from "@google/genai";

import { isEffort, OUT_OF_TURNS, ProviderError, schemaInstructions, type Completion, type CompletionRequest, type CompletionTools, type Effort, type ModelOptions, type Provider } from "./types";

/**
 * Google Gemini, through the Gemini API.
 *
 * GEMINI_API_KEY  (GOOGLE_API_KEY also works)
 * GEMINI_MODEL    defaults to gemini-3.8-flash; set it to the model you want
 * GEMINI_EFFORT   low | medium | high, sent as the thinking level
 *
 * A plain answer is held to the schema by the API. With lookups, the schema
 * is given in the instructions instead and the engine checks the answer, as
 * structured output and function calling are not combined on every model.
 */
export const DEFAULT_GEMINI_MODEL = "gemini-3.8-flash";

const LEVEL: Record<Effort, ThinkingLevel> = {
  low: ThinkingLevel.LOW,
  medium: ThinkingLevel.MEDIUM,
  high: ThinkingLevel.HIGH,
  xhigh: ThinkingLevel.HIGH,
  max: ThinkingLevel.HIGH,
};

export function geminiProvider(env: Record<string, string | undefined> = process.env, opts: ModelOptions = {}): Provider | null {
  const apiKey = env.GEMINI_API_KEY || env.GOOGLE_API_KEY;
  if (!apiKey) return null;
  const model = opts.model?.trim() || env.GEMINI_MODEL?.trim() || DEFAULT_GEMINI_MODEL;
  const effort = opts.effort ?? (isEffort(env.GEMINI_EFFORT) ? env.GEMINI_EFFORT : undefined);
  const ai = new GoogleGenAI({ apiKey });

  const base = (req: CompletionRequest): GenerateContentConfig => ({
    maxOutputTokens: req.maxOutputTokens,
    abortSignal: req.signal,
    ...(effort ? { thinkingConfig: { thinkingLevel: LEVEL[effort] } } : {}),
  });

  const usage = (r: GenerateContentResponse) => ({
    inputTokens: (r.usageMetadata?.promptTokenCount ?? 0) + (r.usageMetadata?.toolUsePromptTokenCount ?? 0),
    // Thinking is billed as output.
    outputTokens: (r.usageMetadata?.candidatesTokenCount ?? 0) + (r.usageMetadata?.thoughtsTokenCount ?? 0),
    cacheReadTokens: r.usageMetadata?.cachedContentTokenCount ?? 0,
  });

  const check = (r: GenerateContentResponse) => {
    if (r.promptFeedback?.blockReason) throw new ProviderError("Gemini declined to review this change.", 422);
    const reason = r.candidates?.[0]?.finishReason;
    if (reason === "MAX_TOKENS") throw new ProviderError("Gemini ran out of room before finishing. Try a smaller pull request.", 422);
    if (reason === "SAFETY" || reason === "RECITATION" || reason === "PROHIBITED_CONTENT") throw new ProviderError("Gemini stopped the answer for safety reasons.", 422);
  };

  async function withTools(req: CompletionRequest, tools: CompletionTools): Promise<Completion> {
    const config: GenerateContentConfig = {
      ...base(req),
      systemInstruction: req.system + schemaInstructions(req.schema),
      tools: [{ functionDeclarations: tools.specs.map((t) => ({ name: t.name, description: t.description, parametersJsonSchema: t.schema })) }],
    };
    const contents: Content[] = [{ role: "user", parts: [{ text: req.user }] }];
    const total = { text: "", model, inputTokens: 0, outputTokens: 0, cacheReadTokens: 0 };

    for (let round = 0; ; round += 1) {
      const r = await ai.models.generateContent({ model, contents, config });
      const u = usage(r);
      total.inputTokens += u.inputTokens;
      total.outputTokens += u.outputTokens;
      total.cacheReadTokens += u.cacheReadTokens;
      total.model = r.modelVersion ?? model;
      check(r);

      const calls = r.functionCalls ?? [];
      if (calls.length === 0) {
        total.text = r.text ?? "";
        return total;
      }
      if (round >= tools.maxRounds + 2) throw new ProviderError("Gemini kept looking things up and never finished.", 502);

      // The model's turn goes back as it came, thought signatures included.
      const turn = r.candidates?.[0]?.content;
      if (turn) contents.push(turn);
      const results = await Promise.all(
        calls.map(async (c) => ({
          functionResponse: { id: c.id, name: c.name, response: { result: round >= tools.maxRounds ? OUT_OF_TURNS : await tools.run(c.name ?? "", c.args ?? {}) } },
        })),
      );
      contents.push({ role: "user", parts: results });
    }
  }

  return {
    id: "gemini",
    label: "Gemini",
    model,
    effort,
    with: (o) => geminiProvider(env, { model: o.model ?? model, effort: o.effort ?? effort }) as Provider,
    async complete(req: CompletionRequest): Promise<Completion> {
      try {
        if (req.tools) return await withTools(req, req.tools);
        const r = await ai.models.generateContent({
          model,
          contents: [{ role: "user", parts: [{ text: req.user }] }],
          config: { ...base(req), systemInstruction: req.system, responseMimeType: "application/json", responseJsonSchema: req.schema.schema },
        });
        check(r);
        return { text: r.text ?? "", model: r.modelVersion ?? model, ...usage(r) };
      } catch (err) {
        if (err instanceof ProviderError) throw err;
        if (err instanceof ApiError) {
          if (err.status === 401 || err.status === 403) throw new ProviderError("Gemini rejected the API key, or it may not use that model.", 503);
          if (err.status === 404) throw new ProviderError(`Gemini does not know the model "${model}".`, 503);
          if (err.status === 429) throw new ProviderError("Gemini is rate limiting requests, or the quota is used up.", 429);
          if (err.status === 400) throw new ProviderError("Gemini rejected the request. The change may be too large to review in one go.", 422);
          throw new ProviderError(`Gemini answered with an error (${err.status}).`, 502);
        }
        if (err instanceof Error && err.name === "AbortError") throw err;
        if (err instanceof TypeError) throw new ProviderError("Could not reach Gemini. Try again.", 504);
        throw err;
      }
    },
  };
}
