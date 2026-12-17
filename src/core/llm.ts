import Anthropic from '@anthropic-ai/sdk';
import type { Effort } from './types.js';

export { Anthropic };

/**
 * The SDK reads ANTHROPIC_API_KEY from the environment. The key is never passed around
 * explicitly, so it cannot end up in an object that gets logged.
 */
export function createClient(): Anthropic {
  return new Anthropic();
}

export interface ModelCallParams {
  model: string;
  effort: Effort;
  maxTokens: number;
  system: Anthropic.TextBlockParam[];
  messages: Anthropic.MessageParam[];
  tools?: Anthropic.Tool[];
  /** JSON Schema for structured output (output_config.format). */
  jsonSchema?: Record<string, unknown>;
}

export interface ModelCallResult {
  message: Anthropic.Message;
  latencyMs: number;
}

/**
 * One Messages API call. No temperature/top_p/top_k: current models reject them, and the
 * variation is controlled by `effort` instead.
 */
export async function callModel(
  client: Anthropic,
  params: ModelCallParams,
): Promise<ModelCallResult> {
  const started = performance.now();
  const message = await client.messages.create({
    model: params.model,
    max_tokens: params.maxTokens,
    output_config: {
      effort: params.effort,
      ...(params.jsonSchema ? { format: { type: 'json_schema', schema: params.jsonSchema } } : {}),
    },
    system: params.system,
    messages: params.messages,
    ...(params.tools ? { tools: params.tools } : {}),
  });
  return { message, latencyMs: Math.round(performance.now() - started) };
}

export function textOf(message: Anthropic.Message): string {
  return message.content
    .filter((b): b is Anthropic.TextBlock => b.type === 'text')
    .map((b) => b.text)
    .join('');
}

/** Error message that is safe to print (no headers, no request body). */
export function describeError(error: unknown): string {
  if (error instanceof Anthropic.AuthenticationError) return 'Invalid API key (401).';
  if (error instanceof Anthropic.RateLimitError) return 'Rate limit reached (429).';
  if (error instanceof Anthropic.BadRequestError) return `Bad request (400): ${error.message}`;
  if (error instanceof Anthropic.APIConnectionError) return 'Could not connect to the API.';
  if (error instanceof Anthropic.APIError) return `API error (${error.status}): ${error.message}`;
  return error instanceof Error ? error.message : String(error);
}
