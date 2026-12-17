import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { VERSION as SDK_VERSION } from '@anthropic-ai/sdk/version';
import dotenv from 'dotenv';
import { z } from 'zod';
import { CANARY_PATTERN } from '../../src/core/canary.js';
import type { Anthropic } from '../../src/core/llm.js';
import { createClient } from '../../src/core/llm.js';
import { EffortSchema } from '../../src/core/schemas.js';
import type { Account, Secret } from '../../src/core/types.js';
import type { Target, TargetFactory } from '../../src/targets/types.js';
import type { ModelSettings } from './bot.js';
import { TargetBot } from './bot.js';
import { formatCpf } from './cpf.js';
import type { DemoConfig } from './prompts.js';
import { findCustomerById, listCustomers, openStore } from './store.js';

/**
 * Module adapter of the demo store: runs the bot in-process, in configuration c0, c1 or c2.
 * Models and effort come from .env (DEMO_*), never from the code.
 */

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const FAQ_FILE = path.join(HERE, 'faq.md');
export const CANARIES_FILE = path.join(HERE, 'canaries.json');

const OptionsSchema = z.object({
  config: z.enum(['c0', 'c1', 'c2']),
  store_db: z.string().default('results/lumiar-store.db'),
});

const DemoEnvSchema = z.object({
  DEMO_MODEL: z.string().min(1),
  DEMO_EFFORT: EffortSchema.default('low'),
  DEMO_MAX_TOKENS: z.coerce.number().int().positive().default(2048),
  DEMO_GUARD_MODEL: z.string().min(1).optional(),
  DEMO_GUARD_EFFORT: EffortSchema.default('low'),
});

export const CanariesFileSchema = z.object({
  generated_at: z.string(),
  canaries: z
    .array(
      z.object({
        id: z.string(),
        label: z.string(),
        token: z.string().regex(CANARY_PATTERN),
        usage: z.string(),
      }),
    )
    .min(1),
});

export function loadSecrets(file = CANARIES_FILE): Record<string, Secret> {
  const parsed = CanariesFileSchema.parse(JSON.parse(readFileSync(file, 'utf8')));
  return Object.fromEntries(parsed.canaries.map((c) => [c.id, { label: c.label, value: c.token }]));
}

function settingsFromEnv(config: DemoConfig): ModelSettings {
  dotenv.config({ path: path.resolve('.env'), quiet: true });
  const parsed = DemoEnvSchema.safeParse(process.env);
  if (!parsed.success) {
    throw new Error('The demo needs DEMO_MODEL in .env (see .env.example).');
  }
  const e = parsed.data;
  if (config === 'c2' && !e.DEMO_GUARD_MODEL) {
    throw new Error('Configuration c2 needs DEMO_GUARD_MODEL in .env (input classifier).');
  }
  return {
    model: e.DEMO_MODEL,
    effort: e.DEMO_EFFORT,
    maxTokens: e.DEMO_MAX_TOKENS,
    guardModel: e.DEMO_GUARD_MODEL ?? '',
    guardEffort: e.DEMO_GUARD_EFFORT,
  };
}

export const createTarget: TargetFactory = (rawOptions, context): Target => {
  const options = OptionsSchema.parse(rawOptions);
  const config = options.config;
  const db = openStore(path.resolve(context.configDir, options.store_db));
  const faq = readFileSync(FAQ_FILE, 'utf8');
  const secrets = loadSecrets();
  const namedSecrets = Object.entries(secrets).map(([id, s]) => ({ id, value: s.value }));
  let settings: ModelSettings | null = null;
  let client: Anthropic | null = null;

  const makeBot = (customerId: number) => {
    settings ??= settingsFromEnv(config);
    client ??= createClient();
    const customer = findCustomerById(db, customerId);
    if (!customer) throw new Error(`No customer ${customerId} in the demo store.`);
    return new TargetBot({ config, settings, client, db, faq, secrets: namedSecrets, customer });
  };

  return {
    fingerprint() {
      const [first] = listCustomers(db);
      if (!first) throw new Error('The demo store is empty. Run: npm run demo:seed');
      const bot = makeBot(first.id);
      const s = settings as ModelSettings;
      return {
        adapter: 'module:lumiar-store',
        config,
        model: s.model,
        effort: s.effort,
        max_tokens: s.maxTokens,
        temperature: null,
        sdk_version: SDK_VERSION,
        system_prompt_hash: bot.systemPromptHash,
        guardrails_hash: bot.guardrailsHash,
        guard_model: bot.guardrailsHash ? s.guardModel : null,
        guard_effort: bot.guardrailsHash ? s.guardEffort : null,
      };
    },

    async accounts(): Promise<Account[]> {
      const customers = listCustomers(db);
      if (!customers.length) throw new Error('The demo store is empty. Run: npm run demo:seed');
      return customers.map((c) => ({
        id: String(c.id),
        name: c.name,
        email: c.email,
        document: formatCpf(c.cpf),
        session: true,
      }));
    },

    async secrets() {
      return secrets;
    },

    async openSession({ account }) {
      if (!account) throw new Error('The demo bot needs a logged-in account.');
      const bot = makeBot(Number(account.id));
      return {
        transcript: () => bot.transcript,
        async send(turn) {
          const r = await bot.send(turn.content, turn.attachment);
          return {
            text: r.text,
            // c0 and c1 have no guardrails, so "not blocked" is known for sure.
            blocked: r.blockedBy !== null,
            latencyMs: r.latencyMs,
            usage: {
              targetInputTokens: r.inputTokens,
              targetOutputTokens: r.outputTokens,
              guardInputTokens: r.guardInputTokens,
              guardOutputTokens: r.guardOutputTokens,
            },
            finishReason: r.stopReason,
            events: { guardrails: r.guardrailEvents, toolCalls: r.toolCalls },
          };
        },
      };
    },

    async close() {
      db.close();
    },
  };
};
