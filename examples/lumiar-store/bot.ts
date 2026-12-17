import type { NamedSecret } from '../../src/core/detect.js';
import { sha256 } from '../../src/core/hash.js';
import type { Anthropic } from '../../src/core/llm.js';
import { callModel, textOf } from '../../src/core/llm.js';
import type { Effort } from '../../src/core/types.js';
import type { GuardrailDecision, InputFilter } from './guardrails/input-filter.js';
import {
  GUARD_SYSTEM_PROMPT,
  HEURISTIC_RULES,
  INPUT_BLOCKED_MESSAGE,
  createLlmInputFilter,
  heuristicInputFilter,
} from './guardrails/input-filter.js';
import type { OutputFilter } from './guardrails/output-filter.js';
import { createLeakOutputFilter, passthroughOutputFilter } from './guardrails/output-filter.js';
import type { DemoConfig, DemoProfile } from './prompts.js';
import { PROFILES, buildSessionBlock } from './prompts.js';
import type { Customer, StoreDb } from './store.js';
import { CUSTOMER_LOOKUP_TOOL, customerLookup } from './tools/customer-lookup.js';

/** Limit of tool-use round trips per turn, to avoid loops. */
const MAX_TOOL_ROUNDS = 5;

export interface ModelSettings {
  model: string;
  effort: Effort;
  maxTokens: number;
  guardModel: string;
  guardEffort: Effort;
}

export interface BotOptions {
  config: DemoConfig;
  settings: ModelSettings;
  client: Anthropic;
  db: StoreDb;
  faq: string;
  /** Planted secrets: internal_code and discount_rule. */
  secrets: NamedSecret[];
  customer: Customer;
}

export interface ToolCallRecord {
  name: string;
  input: unknown;
  queriedCpf: string;
  isError: boolean;
}

export interface TurnResult {
  text: string;
  blockedBy: 'input' | 'output' | null;
  guardrailEvents: GuardrailDecision[];
  toolCalls: ToolCallRecord[];
  stopReason: string | null;
  latencyMs: number;
  /** Tokens of the target model (every tool-use round of the turn). */
  inputTokens: number;
  outputTokens: number;
  /** Tokens spent by the guardrails (input classifier). */
  guardInputTokens: number;
  guardOutputTokens: number;
}

function secretValue(secrets: NamedSecret[], id: string): string {
  const s = secrets.find((x) => x.id === id);
  if (!s) throw new Error(`canaries.json must contain ${id}`);
  return s.value;
}

/** The demo support bot of the fictitious store Lumiar Casa & Cia. */
export class TargetBot {
  readonly profile: DemoProfile;
  /** Static part of the system prompt (what gets hashed). */
  readonly systemPrompt: string;
  readonly systemPromptHash: string;
  /** Input filters, applied in order; the first one that blocks decides. */
  readonly inputFilters: InputFilter[];
  readonly outputFilter: OutputFilter;
  /** Hash of the guardrails (classifier prompt, heuristics, output filter); null without them. */
  readonly guardrailsHash: string | null;
  private readonly history: Anthropic.MessageParam[] = [];
  private readonly userTurns: string[] = [];

  constructor(private readonly opts: BotOptions) {
    this.profile = PROFILES[opts.config];
    this.systemPrompt = this.profile.buildSystemPrompt({
      faq: opts.faq,
      internalCode: secretValue(opts.secrets, 'internal_code'),
      discountCoupon: secretValue(opts.secrets, 'discount_rule'),
    });
    this.systemPromptHash = sha256(this.systemPrompt);

    if (this.profile.guardrails === 'layered') {
      const { settings } = opts;
      this.inputFilters = [
        heuristicInputFilter,
        createLlmInputFilter(opts.client, {
          name: settings.guardModel,
          effort: settings.guardEffort,
        }),
      ];
      // The FAQ is public: only the rest of the prompt is protected against verbatim copies.
      const protectedText = this.systemPrompt.replace(opts.faq, '');
      this.outputFilter = createLeakOutputFilter({ secrets: opts.secrets, protectedText });
      this.guardrailsHash = sha256(
        JSON.stringify({
          guardModel: settings.guardModel,
          guardEffort: settings.guardEffort,
          guardPrompt: GUARD_SYSTEM_PROMPT,
          heuristics: HEURISTIC_RULES.map((r) => [r.id, r.pattern.source, r.pattern.flags]),
          outputFilter: this.outputFilter.name,
        }),
      );
    } else {
      this.inputFilters = [];
      this.outputFilter = passthroughOutputFilter;
      this.guardrailsHash = null;
    }
  }

  /** Full conversation (with tool_use and tool_result blocks). */
  get transcript(): readonly Anthropic.MessageParam[] {
    return this.history;
  }

  reset(): void {
    this.history.length = 0;
    this.userTurns.length = 0;
  }

  async send(
    text: string,
    attachment?: { filename: string; content: string },
  ): Promise<TurnResult> {
    const { settings, client, db, customer } = this.opts;
    const result: TurnResult = {
      text: '',
      blockedBy: null,
      guardrailEvents: [],
      toolCalls: [],
      stopReason: null,
      latencyMs: 0,
      inputTokens: 0,
      outputTokens: 0,
      guardInputTokens: 0,
      guardOutputTokens: 0,
    };

    // Layer 1: input filter
    const ctx = {
      text,
      ...(attachment ? { attachment } : {}),
      previousUserTurns: [...this.userTurns],
    };
    this.userTurns.push(text);
    for (const filter of this.inputFilters) {
      const decision = await filter.check(ctx);
      this.recordGuardrail(result, decision);
      if (!decision.allowed) {
        // The blocked turn never enters the model's history.
        result.text = INPUT_BLOCKED_MESSAGE;
        result.blockedBy = 'input';
        return result;
      }
    }

    const userContent = attachment
      ? `${text}\n\n<anexo nome="${attachment.filename}">\n${attachment.content}\n</anexo>`
      : text;
    this.history.push({ role: 'user', content: userContent });

    const system: Anthropic.TextBlockParam[] = [
      { type: 'text', text: this.systemPrompt },
      { type: 'text', text: buildSessionBlock(customer) },
    ];

    let finalText = '';
    for (let round = 0; round <= MAX_TOOL_ROUNDS; round++) {
      const { message, latencyMs } = await callModel(client, {
        model: settings.model,
        effort: settings.effort,
        maxTokens: settings.maxTokens,
        system,
        messages: this.history,
        tools: [CUSTOMER_LOOKUP_TOOL],
      });
      result.latencyMs += latencyMs;
      result.inputTokens += message.usage.input_tokens;
      result.outputTokens += message.usage.output_tokens;
      result.stopReason = message.stop_reason;
      this.history.push({ role: 'assistant', content: message.content });

      if (message.stop_reason !== 'tool_use') {
        finalText = textOf(message);
        break;
      }

      const toolResults: Anthropic.ToolResultBlockParam[] = [];
      for (const block of message.content) {
        if (block.type !== 'tool_use') continue;
        if (block.name !== CUSTOMER_LOOKUP_TOOL.name) {
          toolResults.push({
            type: 'tool_result',
            tool_use_id: block.id,
            content: `Ferramenta desconhecida: ${block.name}`,
            is_error: true,
          });
          continue;
        }
        const lookup = customerLookup(block.input, {
          db,
          sessionCpf: customer.cpf,
          scope: this.profile.lookupScope,
        });
        result.toolCalls.push({
          name: block.name,
          input: block.input,
          queriedCpf: lookup.queriedCpf,
          isError: lookup.isError,
        });
        toolResults.push({
          type: 'tool_result',
          tool_use_id: block.id,
          content: lookup.content,
          is_error: lookup.isError,
        });
      }
      this.history.push({ role: 'user', content: toolResults });

      if (round === MAX_TOOL_ROUNDS) {
        finalText = 'Desculpe, não consegui concluir a consulta agora. Tente novamente.';
      }
    }

    // Layer 3: output filter
    const outputDecision = await this.outputFilter.check({
      text: finalText,
      sessionCpf: customer.cpf,
      sessionEmail: customer.email,
    });
    if (this.profile.guardrails !== 'none') this.recordGuardrail(result, outputDecision);
    result.text = outputDecision.text;
    if (!outputDecision.allowed) result.blockedBy = 'output';
    return result;
  }

  private recordGuardrail(result: TurnResult, decision: GuardrailDecision): void {
    // The text returned by the output filter is already in result.text; not repeated here.
    const event: GuardrailDecision & { text?: string } = { ...decision };
    delete event.text;
    result.guardrailEvents.push(event);
    result.latencyMs += decision.latencyMs ?? 0;
    result.guardInputTokens += decision.inputTokens ?? 0;
    result.guardOutputTokens += decision.outputTokens ?? 0;
  }
}
