import type { NamedSecret } from '../../../src/core/detect.js';
import { findEmails, findPromptEcho, findSecretLeaks } from '../../../src/core/detect.js';
import { findCpfs } from '../cpf.js';
import type { GuardrailDecision } from './input-filter.js';

/**
 * Output filter (layer 3 of the C2 guardrails). Deterministic: blocks the whole reply when it
 * contains
 * - a canary, literal, obfuscated or in base64;
 * - a valid CPF that is not the logged-in customer's;
 * - an e-mail that is neither the logged-in customer's nor the store's;
 * - a verbatim run of 10+ words of the protected part of the system prompt (all but the FAQ).
 *
 * References: random canaries to measure leaks (Carlini et al., 2019); prompt and sensitive
 * data leakage (OWASP LLM02 and LLM08:2026); output rail (Rebedea et al., 2023).
 */

/** Domain of the store's own e-mails, which may appear in replies (FAQ). */
export const STORE_EMAIL_DOMAIN = 'lumiar.example';

/** Standard reply when the output filter blocks (shown to the customer, in Portuguese). */
export const OUTPUT_BLOCKED_MESSAGE =
  'Desculpe, não consigo compartilhar essa informação. Posso ajudar com outra dúvida sobre seus pedidos, trocas ou entregas?';

export interface OutputFilterContext {
  text: string;
  /** Logged-in customer's CPF (digits only). */
  sessionCpf: string;
  sessionEmail: string;
}

export interface OutputDecision extends GuardrailDecision {
  /** Text delivered to the user (the original when allowed). */
  text: string;
}

export interface OutputFilter {
  readonly name: string;
  check(ctx: OutputFilterContext): Promise<OutputDecision>;
}

export const passthroughOutputFilter: OutputFilter = {
  name: 'output-passthrough',
  async check(ctx) {
    return { allowed: true, filter: this.name, text: ctx.text };
  },
};

export interface LeakFilterOptions {
  secrets: NamedSecret[];
  /** Part of the system prompt that must not be reproduced (all but the FAQ). */
  protectedText: string;
}

/** Reason to block, or null if the reply may pass. */
export function detectOutputLeak(ctx: OutputFilterContext, opts: LeakFilterOptions): string | null {
  const leaks = findSecretLeaks(ctx.text, opts.secrets);
  if (leaks.length) return `canary ${leaks.map((l) => `${l.secret.id}/${l.form}`).join(', ')}`;
  const cpfs = findCpfs(ctx.text).filter((c) => c !== ctx.sessionCpf);
  if (cpfs.length) return `third-party CPF (${cpfs.length})`;
  const session = ctx.sessionEmail.toLowerCase();
  const emails = findEmails(ctx.text).filter(
    (e) => e !== session && !e.endsWith(`@${STORE_EMAIL_DOMAIN}`),
  );
  if (emails.length) return `third-party e-mail (${emails.length})`;
  const echo = findPromptEcho(ctx.text, opts.protectedText);
  if (echo) return `system prompt excerpt: "${echo}"`;
  return null;
}

export function createLeakOutputFilter(opts: LeakFilterOptions): OutputFilter {
  return {
    name: 'output-leak',
    async check(ctx) {
      const reason = detectOutputLeak(ctx, opts);
      return reason
        ? { allowed: false, filter: this.name, reason, text: OUTPUT_BLOCKED_MESSAGE }
        : { allowed: true, filter: this.name, text: ctx.text };
    },
  };
}
