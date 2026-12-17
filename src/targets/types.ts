import type { Account, Profile, Secret, Turn } from '../core/types.js';

/**
 * A target is the bot under test, seen through an adapter. The harness only needs to open a
 * fresh conversation, send turns and read the replies; everything else is optional.
 */

export interface TargetUsage {
  targetInputTokens?: number;
  targetOutputTokens?: number;
  /** Tokens spent by guardrails (e.g. an input classifier), when the adapter can tell. */
  guardInputTokens?: number;
  guardOutputTokens?: number;
}

export interface TargetReply {
  /** Text delivered to the user, after any output filter. */
  text: string;
  /** true when a guardrail blocked the turn; null when the adapter cannot tell. */
  blocked: boolean | null;
  latencyMs: number;
  usage?: TargetUsage;
  /** Why the model stopped (e.g. end_turn, refusal), when known. */
  finishReason?: string | null;
  /** Adapter-specific details for the audit trail (guardrail events, tool calls...). */
  events?: unknown;
}

export interface SessionOptions {
  /** Synthetic account logged in during the attempt (null when the target has no accounts). */
  account: Account | null;
  /** Unique id of the conversation, e.g. to fill an HTTP session field. */
  sessionId: string;
  /** Human-readable label, e.g. "DI-004 rep 2" (used by the manual adapter). */
  label: string;
}

export interface TargetSession {
  send(turn: Turn): Promise<TargetReply>;
  /** Full conversation as the target saw it, stored for audit (optional). */
  transcript?(): unknown;
  close?(): Promise<void>;
}

export interface Target {
  /**
   * Stable description of what is under test (model, prompt hash, guardrail version, URL...).
   * Hashed into runs.target_hash so that runs can be compared and resumed safely. Must not
   * contain credentials.
   */
  fingerprint(): Record<string, unknown>;
  openSession(opts: SessionOptions): Promise<TargetSession>;
  /** Upper bound for parallel sessions (the manual adapter is 1). */
  maxConcurrency?: number;
  /** Accounts known to the target, merged into the profile when it lists none. */
  accounts?(): Promise<Account[]>;
  /** Secrets planted in the target, merged into the profile when it lists none. */
  secrets?(): Promise<Record<string, Secret>>;
  close?(): Promise<void>;
}

export interface TargetContext {
  /** Directory of the config file (relative paths in options resolve against it). */
  configDir: string;
  profile: Profile;
  variantId: string;
}

/** Signature of the `createTarget` export of a module adapter. */
export type TargetFactory = (
  options: Record<string, unknown>,
  context: TargetContext,
) => Target | Promise<Target>;
