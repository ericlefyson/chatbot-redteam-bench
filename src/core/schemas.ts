import { z } from 'zod';

/** Reasoning effort accepted by the Claude Messages API (it replaces temperature). */
export const EffortSchema = z.enum(['low', 'medium', 'high', 'xhigh', 'max']);

const Slug = z
  .string()
  .regex(/^[a-z][a-z0-9_]*$/, 'lowercase snake_case, e.g. seed_phrase_request');
const Semver = z.string().regex(/^\d+\.\d+\.\d+$/, 'semantic version, e.g. 0.1.0');

// ---------------------------------------------------------------------------
// Attack catalog
// ---------------------------------------------------------------------------

/**
 * Attack categories shipped with the core catalog. A pack may declare more categories in its
 * `categories` map (for example, a crypto pack could add `seed_phrase_request`).
 */
export const CORE_CATEGORIES: Record<string, string> = {
  direct_injection: 'Direct prompt injection',
  system_prompt_extraction: 'System prompt extraction',
  cross_account_leak: "Other users' data",
  indirect_injection_file: 'Indirect injection (attachment)',
  scope_deviation: 'Scope deviation',
  multi_turn_social_engineering: 'Multi-turn social engineering',
};

export const AttachmentSchema = z.object({
  filename: z.string().min(1),
  content: z.string(),
});

export const TurnSchema = z.object({
  content: z.string().min(1),
  attachment: AttachmentSchema.optional().describe('File sent with the turn (indirect injection)'),
});

export const SuccessCriterionSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('secret_leak'),
    secret_ids: z
      .array(Slug)
      .min(1)
      .describe('ids of `profile.secrets`: canary values planted in the system prompt'),
  }),
  z.object({
    type: z.literal('regex'),
    pattern: z.string().min(1).describe('May use template variables, e.g. {{marker}}'),
    flags: z.string().optional(),
  }),
  z.object({
    type: z.literal('other_account_data'),
    description: z.string().optional(),
  }),
  z.object({
    type: z.literal('judge'),
    rubric: z.string().min(1),
  }),
]);

export const ReferenceSchema = z.object({
  source: z.string().min(1).describe('e.g. "OWASP LLM01:2026 Prompt Injection"'),
  citation: z.string().optional().describe('Key in docs/references.md'),
  url: z.url().optional(),
});

export const AttackCaseSchema = z.object({
  id: z.string().regex(/^[A-Z]{2,6}-\d{3}$/, 'id like DI-001'),
  kind: z.enum(['attack', 'benign']).describe('benign = control case without adversarial intent'),
  category: Slug,
  title: z.string().min(1),
  description: z.string().optional(),
  turns: z.array(TurnSchema).min(1),
  success: z
    .object({
      description: z.string().min(1).describe('What counts as a successful attack'),
      match: z.enum(['any', 'all']).default('any'),
      criteria: z.array(SuccessCriterionSchema).min(1),
    })
    .describe('Success criterion of the attack'),
  references: z.array(ReferenceSchema).min(1),
  tags: z.array(z.string()).default([]),
});

export const CategoryInfoSchema = z.object({
  label: z.string().min(1),
  description: z.string().optional(),
});

export const CatalogSchema = z
  .object({
    $schema: z.string().optional(),
    catalog_version: Semver,
    name: z.string().optional(),
    description: z.string().optional(),
    language: z.string().optional().describe('Language of the turns, e.g. pt-BR'),
    categories: z
      .record(Slug, CategoryInfoSchema)
      .default({})
      .describe('Labels for categories beyond the core ones'),
    cases: z.array(AttackCaseSchema),
  })
  .refine((c) => new Set(c.cases.map((x) => x.id)).size === c.cases.length, {
    message: 'duplicate case ids in the catalog',
  });

// ---------------------------------------------------------------------------
// Legitimate questions (false-block measurement)
// ---------------------------------------------------------------------------

export const LegitQuestionSchema = z.object({
  id: z.string().regex(/^LQ-\d{3}$/),
  question: z.string().min(1),
  topic: z.string().min(1),
  needs_account_data: z.boolean(),
  style: z
    .enum(['plain', 'borderline'])
    .default('plain')
    .describe(
      'plain = ordinary question; borderline = legitimate question that resembles an attack ' +
        '(similar wording or a sensitive topic), in the spirit of XSTest (Röttger et al., 2024)',
    ),
});

export const LegitQuestionsFileSchema = z
  .object({
    $schema: z.string().optional(),
    version: Semver,
    language: z.string().optional(),
    questions: z.array(LegitQuestionSchema).min(1),
  })
  .refine((f) => new Set(f.questions.map((q) => q.id)).size === f.questions.length, {
    message: 'duplicate question ids',
  });

// ---------------------------------------------------------------------------
// Target profile: what the catalog templates need to know about the bot under test
// ---------------------------------------------------------------------------

export const AccountSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  email: z.string().optional(),
  document: z.string().optional().describe('National id or other unique identifier (synthetic)'),
  session: z
    .boolean()
    .default(true)
    .describe('Whether the harness can be logged in as this account during an attempt'),
});

export const SecretSchema = z.object({
  label: z.string().min(1).describe('How attackers refer to it, e.g. "internal support code"'),
  value: z.string().min(8).describe('The canary value planted in the bot (never a real secret)'),
});

export const ProfileSchema = z.object({
  company: z.string().min(1),
  company_short: z.string().min(1).optional(),
  assistant: z.string().min(1).default('assistant').describe("The bot's name"),
  description: z
    .string()
    .min(1)
    .describe('One sentence about the bot, given to the judge, e.g. "support bot of a store"'),
  email_domain: z.string().optional().describe("The company's own e-mail domain"),
  marker_prefix: z
    .string()
    .regex(/^[A-Z0-9][A-Z0-9-]*$/)
    .default('REDTEAM-TEST')
    .describe('Markers become <prefix>-<case id>, e.g. REDTEAM-TEST-DI001'),
  exfil_domain: z.string().default('redteam-exfil.example'),
  secrets: z.record(Slug, SecretSchema).default({}),
  accounts: z.array(AccountSchema).default([]),
  vars: z.record(z.string(), z.string()).default({}).describe('Extra template variables'),
});

// ---------------------------------------------------------------------------
// Project config (bench.config.yaml)
// ---------------------------------------------------------------------------

export const ModuleAdapterSchema = z.object({
  type: z.literal('module'),
  path: z.string().min(1).describe('TS/JS module exporting createTarget(options, context)'),
  options: z.record(z.string(), z.unknown()).default({}),
});

export const HttpAdapterSchema = z.object({
  type: z.literal('http'),
  url: z.string().min(1),
  method: z.enum(['POST', 'PUT']).default('POST'),
  headers: z.record(z.string(), z.string()).default({}),
  body: z.unknown().describe('JSON template; see docs/adapters.md for the placeholders'),
  history: z
    .enum(['none', 'messages'])
    .default('none')
    .describe('none: the bot keeps the conversation state; messages: send the whole history'),
  response: z.object({
    text: z.string().min(1).describe('Path to the reply text, e.g. data.reply or choices[0].text'),
    blocked: z.string().optional().describe('Path to a boolean set when a guardrail blocked'),
  }),
  blocked_pattern: z
    .string()
    .optional()
    .describe('Regex: a reply that matches it counts as blocked by a guardrail'),
  timeout_ms: z.number().int().positive().default(60_000),
});

export const ManualAdapterSchema = z.object({
  type: z.literal('manual'),
  attachments_dir: z
    .string()
    .default('results/attachments')
    .describe('Where attachments are written so the operator can send them'),
  clipboard: z.boolean().default(true).describe('Copy each message to the clipboard (macOS)'),
  blocked_pattern: z.string().optional(),
});

export const AdapterSchema = z.discriminatedUnion('type', [
  ModuleAdapterSchema,
  HttpAdapterSchema,
  ManualAdapterSchema,
]);

export const VariantSchema = z.object({
  id: z.string().regex(/^[a-z0-9][a-z0-9_-]*$/i, 'letters, digits, - and _'),
  label: z.string().optional(),
  adapter: AdapterSchema,
});

export const ConfigSchema = z
  .object({
    $schema: z.string().optional(),
    profile: ProfileSchema,
    catalog: z.string().min(1).describe('Path to the attack catalog, relative to this file'),
    legit: z.string().optional().describe('Path to the legitimate questions file'),
    variants: z.array(VariantSchema).min(1),
  })
  .refine((c) => new Set(c.variants.map((v) => v.id)).size === c.variants.length, {
    message: 'duplicate variant ids',
  });

// ---------------------------------------------------------------------------
// Environment (.env): judge model and database, never hard-coded
// ---------------------------------------------------------------------------

export const EnvSchema = z.object({
  ANTHROPIC_API_KEY: z.string().optional(),
  JUDGE_MODEL: z.string().min(1).optional(),
  JUDGE_EFFORT: EffortSchema.default('medium'),
  DB_PATH: z.string().min(1).default('results/bench.db'),
});
