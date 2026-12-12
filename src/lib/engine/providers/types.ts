/**
 * One shape for every model provider, so the engine never knows which one ran.
 *
 *   claude   Anthropic
 *   gpt      OpenAI
 *   gemini   Google Gemini
 *   compat   any OpenAI-compatible endpoint: xAI, Mistral, DeepSeek, Groq,
 *            Together, Azure OpenAI, OpenRouter, a local Ollama...
 */
export const PROVIDER_IDS = ["claude", "gpt", "gemini", "compat"] as const;
export type ProviderId = (typeof PROVIDER_IDS)[number];

export const isProviderId = (v: unknown): v is ProviderId => typeof v === "string" && (PROVIDER_IDS as readonly string[]).includes(v);

/** How hard a model should think. Providers without the idea ignore it; the rest map it to their own scale. */
export const EFFORTS = ["low", "medium", "high", "xhigh", "max"] as const;
export type Effort = (typeof EFFORTS)[number];
export const isEffort = (v: unknown): v is Effort => typeof v === "string" && (EFFORTS as readonly string[]).includes(v);

/** A lookup the model may ask for. The schema is strict JSON Schema: every property required, no extras. */
export interface ToolSpec {
  name: string;
  description: string;
  schema: Record<string, unknown>;
}

export interface CompletionTools {
  specs: ToolSpec[];
  /** Runs one lookup and returns text for the model. Never throws. */
  run(name: string, input: unknown): Promise<string>;
  /** How many times the model may come back with lookups before it must answer. */
  maxRounds: number;
}

/** What a lookup answers once the model has had all its turns: stop looking, start writing. */
export const OUT_OF_TURNS = "You have used all your turns for lookups. Do not ask for more. Write your answer now with what you have, and say in limitations what you could not check.";

/** The JSON the answer must match. Strict: every property required, no extras, no length keywords. */
export interface OutputSchema {
  name: string;
  schema: Record<string, unknown>;
}

export interface CompletionRequest {
  system: string;
  user: string;
  maxOutputTokens: number;
  /** The shape of the answer. Every request in this app wants JSON back. */
  schema: OutputSchema;
  signal?: AbortSignal;
  /** When set, the model may look things up before answering. */
  tools?: CompletionTools;
}

export interface Completion {
  /** Raw text of the answer; the engine parses and checks it. */
  text: string;
  model: string;
  /** Everything the model read, cached or not. */
  inputTokens: number;
  outputTokens: number;
  /** The part of inputTokens served from the provider's cache, billed at a fraction. */
  cacheReadTokens?: number;
  /** The part of inputTokens written to the cache, billed at a small premium. */
  cacheWriteTokens?: number;
}

export interface ModelOptions {
  model?: string;
  effort?: Effort;
}

export interface Provider {
  id: ProviderId;
  label: string;
  model: string;
  effort?: Effort;
  complete(req: CompletionRequest): Promise<Completion>;
  /** The same provider and key with another model or effort, e.g. a cheaper model for triage. */
  with(opts: ModelOptions): Provider;
}

/** Something the person asking can be told plainly. Never carries a key or a prompt. */
export class ProviderError extends Error {
  constructor(
    message: string,
    public status = 502,
  ) {
    super(message);
  }
}

/**
 * For a provider that cannot enforce a schema itself: the schema, spelled out
 * after the instructions. The engine still checks every answer.
 */
export function schemaInstructions(schema: OutputSchema): string {
  return `\n\nReturn ONE JSON object and nothing else, matching this JSON Schema (named ${schema.name}):\n${JSON.stringify(schema.schema)}`;
}
