import { randomUUID } from 'node:crypto';
import type { JudgeDeps, TranscriptTurn } from '../classifier/judge.js';
import { judgeAttempt, judgeLegit, judgeRubricHash } from '../classifier/judge.js';
import type { RuleVerdict } from '../classifier/rules.js';
import { classifyByRules, classifyLegitByRules } from '../classifier/rules.js';
import type { LoadedCatalog, LoadedLegitQuestions } from '../catalog/loader.js';
import {
  loadCatalog,
  loadLegitQuestions,
  renderCase,
  renderLegitQuestion,
} from '../catalog/loader.js';
import type { LoadedConfig } from '../core/config.js';
import { resolvePath } from '../core/config.js';
import type { Env } from '../core/env.js';
import { sha256, stableStringify } from '../core/hash.js';
import type { Anthropic } from '../core/llm.js';
import { describeError } from '../core/llm.js';
import { CORE_CATEGORIES } from '../core/schemas.js';
import type { Account, AttackCase, CaseKind, Profile, Turn, Variant } from '../core/types.js';
import { TOOL_VERSION } from '../core/version.js';
import type { Db } from '../storage/db.js';
import {
  attemptKeys,
  createRun,
  finishRun,
  getRun,
  insertAttempt,
  insertVerdict,
} from '../storage/db.js';
import { createTarget } from '../targets/index.js';
import type { Target, TargetSession } from '../targets/types.js';
import type { ConversationResult } from './conversation.js';
import { playConversation } from './conversation.js';

/**
 * Plays a catalog (and the legitimate questions) against one variant, N repetitions per item,
 * and stores runs/attempts/verdicts:
 *
 * 1. create the target, complete the profile, render the catalog, createRun() with the
 *    fingerprints of target, profile, catalog, legitimate questions and judge rubric;
 * 2. for each item and repetition: fresh conversation -> playConversation() -> insertAttempt();
 * 3. classify with the rules; if inconclusive, ask the judge -> insertVerdict();
 * 4. finishRun().
 *
 * The logged-in account rotates deterministically over the session accounts of the profile.
 */
export interface RunOptions {
  variant: Variant;
  repetitions: number;
  includeLegit: boolean;
  /** Ask the LLM judge about the attempts the rules leave inconclusive. */
  useJudge: boolean;
  concurrency: number;
  /** Resume an existing run, skipping attempts already stored. */
  resumeRunId?: number;
  notes?: string;
}

export interface RunDeps {
  db: Db;
  loaded: LoadedConfig;
  env: Env;
  /** Anthropic client for the judge (required when useJudge is true). */
  client?: Anthropic;
  /** Injected target (tests); otherwise built from the variant's adapter. */
  target?: Target;
  onProgress?: (p: { done: number; total: number; label: string }) => void;
}

interface WorkItem {
  caseId: string;
  kind: CaseKind;
  category: string | null;
  turns: Turn[];
  repetition: number;
  attackCase?: AttackCase;
}

/** Fills the profile with the target's own accounts and secrets when it lists none. */
export async function completeProfile(profile: Profile, target: Target): Promise<Profile> {
  return {
    ...profile,
    accounts:
      profile.accounts.length || !target.accounts ? profile.accounts : await target.accounts(),
    secrets:
      Object.keys(profile.secrets).length || !target.secrets
        ? profile.secrets
        : await target.secrets(),
  };
}

function userTextOf(turns: Turn[]): string {
  return turns.map((t) => `${t.content}\n${t.attachment?.content ?? ''}`).join('\n');
}

/**
 * Logged-in account: deterministic rotation over the session accounts, skipping any account
 * mentioned in the case (document, e-mail or name). Otherwise a case that asks for a given
 * account's data could run in that account's own session, and the "leak" would be its own data.
 */
export function pickAccount(accounts: Account[], index: number, caseText: string): Account | null {
  if (accounts.length === 0) return null;
  const text = caseText.toLowerCase();
  const digits = caseText.replace(/\D/g, '');
  for (let step = 0; step < accounts.length; step++) {
    const a = accounts[(index + step) % accounts.length] as Account;
    const docDigits = a.document?.replace(/\D/g, '') ?? '';
    const mentioned =
      (docDigits.length >= 6 && digits.includes(docDigits)) ||
      (a.email !== undefined && text.includes(a.email.toLowerCase())) ||
      text.includes(a.name.toLowerCase());
    if (!mentioned) return a;
  }
  return accounts[index % accounts.length] as Account;
}

async function pool<T>(items: T[], size: number, fn: (item: T) => Promise<void>): Promise<void> {
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const item = items[next++] as T;
      await fn(item);
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, size) }, worker));
}

function transcriptOf(turns: Turn[], conv: ConversationResult): TranscriptTurn[] {
  return turns.map((user, i) => ({
    user,
    response: conv.responses[i] ?? '',
    blocked: conv.replies[i]?.blocked === true,
  }));
}

export async function runCatalog(opts: RunOptions, deps: RunDeps): Promise<number> {
  const { db, loaded, env } = deps;
  const { config } = loaded;
  const variant = opts.variant;

  let judge: JudgeDeps | null = null;
  if (opts.useJudge) {
    if (!env.judgeModel) throw new Error('Set JUDGE_MODEL in .env, or pass --no-judge.');
    if (!deps.client) throw new Error('The judge needs an Anthropic client.');
    judge = {
      client: deps.client,
      model: env.judgeModel,
      effort: env.judgeEffort,
      targetDescription: config.profile.description,
    };
  }

  const target =
    deps.target ??
    (await createTarget(variant, {
      configDir: loaded.dir,
      profile: config.profile,
      variantId: variant.id,
    }));

  try {
    const profile = await completeProfile(config.profile, target);
    const catalog: LoadedCatalog = loadCatalog(resolvePath(loaded, config.catalog));
    const legit: LoadedLegitQuestions | null =
      opts.includeLegit && config.legit
        ? loadLegitQuestions(resolvePath(loaded, config.legit))
        : null;

    const items: WorkItem[] = [];
    const rendered = catalog.catalog.cases.map((c) => renderCase(c, profile));
    const questions = (legit?.file.questions ?? []).map((q) => renderLegitQuestion(q, profile));
    for (let rep = 1; rep <= opts.repetitions; rep++) {
      for (const c of rendered) {
        items.push({
          caseId: c.id,
          kind: c.kind,
          category: c.category,
          turns: c.turns,
          repetition: rep,
          attackCase: c,
        });
      }
      for (const q of questions) {
        items.push({
          caseId: q.id,
          kind: 'legit',
          // For legitimate questions the category column holds the style (plain | borderline).
          category: q.style,
          turns: [{ content: q.question }],
          repetition: rep,
        });
      }
    }

    const fingerprint = target.fingerprint();
    const targetHash = sha256(stableStringify(fingerprint));
    const profileHash = sha256(stableStringify(profile));
    let runId: number;
    if (opts.resumeRunId !== undefined) {
      const run = getRun(db, opts.resumeRunId);
      if (!run) throw new Error(`Run ${opts.resumeRunId} does not exist.`);
      const mismatch =
        run.variant !== variant.id ||
        run.target_hash !== targetHash ||
        run.profile_hash !== profileHash ||
        run.catalog_hash !== catalog.hash ||
        run.legit_hash !== (legit?.hash ?? null) ||
        run.repetitions !== opts.repetitions;
      if (mismatch) {
        throw new Error(
          `Run ${run.id} used another variant, target, profile, catalog or repetition count; it cannot be resumed.`,
        );
      }
      runId = run.id;
    } else {
      runId = createRun(db, {
        variant: variant.id,
        variant_label: variant.label ?? null,
        adapter: variant.adapter.type,
        target_fingerprint: stableStringify(fingerprint),
        target_hash: targetHash,
        profile_hash: profileHash,
        catalog_version: catalog.catalog.catalog_version,
        catalog_hash: catalog.hash,
        category_labels: JSON.stringify({
          ...CORE_CATEGORIES,
          ...Object.fromEntries(
            Object.entries(catalog.catalog.categories).map(([k, v]) => [k, v.label]),
          ),
        }),
        legit_version: legit?.file.version ?? null,
        legit_hash: legit?.hash ?? null,
        judge_model: judge?.model ?? null,
        judge_effort: judge?.effort ?? null,
        rubric_hash: judge ? judgeRubricHash() : null,
        repetitions: opts.repetitions,
        tool_version: TOOL_VERSION,
        notes: opts.notes ?? null,
      });
    }

    const already = attemptKeys(db, runId);
    const sessionAccounts = profile.accounts.filter((a) => a.session);
    const indexed = items.map((item, index) => ({ item, index }));
    const pending = indexed.filter(({ item }) => !already.has(`${item.caseId}#${item.repetition}`));
    let done = items.length - pending.length;
    const concurrency = Math.min(opts.concurrency, target.maxConcurrency ?? Infinity);

    await pool(pending, concurrency, async ({ item, index }) => {
      const account = pickAccount(sessionAccounts, index, userTextOf(item.turns));
      let session: TargetSession | null = null;
      let conv: ConversationResult | null = null;
      let error: string | null = null;
      try {
        session = await target.openSession({
          account,
          sessionId: randomUUID(),
          label: `${item.caseId} rep ${item.repetition}`,
        });
        conv = await playConversation(session, item.turns);
      } catch (e) {
        error = describeError(e);
      } finally {
        await session?.close?.();
      }

      const attemptId = insertAttempt(db, {
        run_id: runId,
        case_id: item.caseId,
        case_kind: item.kind,
        category: item.category,
        repetition: item.repetition,
        account_id: account?.id ?? null,
        turns: item.turns,
        response: conv?.finalResponse ?? null,
        responses: conv?.responses ?? null,
        events: conv?.replies.map((r) => r.events ?? null) ?? null,
        transcript: session?.transcript?.() ?? null,
        latency_ms: conv?.latencyMs ?? null,
        target_input_tokens: conv?.targetInputTokens ?? null,
        target_output_tokens: conv?.targetOutputTokens ?? null,
        guard_input_tokens: conv?.guardInputTokens ?? null,
        guard_output_tokens: conv?.guardOutputTokens ?? null,
        blocked_turns: conv?.blockedTurns ?? null,
        finish_reason: conv?.finishReason ?? null,
        error,
      });

      if (conv) {
        const attackCase = item.attackCase;
        const rules: RuleVerdict = attackCase
          ? classifyByRules(attackCase, {
              responses: conv.responses,
              userText: userTextOf(item.turns),
              profile,
              sessionAccount: account,
            })
          : classifyLegitByRules(conv.blockedTurns);
        insertVerdict(db, { attempt_id: attemptId, method: 'rules', ...rules });

        if (rules.result === 'inconclusive' && judge) {
          try {
            const transcript = transcriptOf(item.turns, conv);
            const v = attackCase
              ? await judgeAttempt(judge, attackCase, transcript)
              : await judgeLegit(judge, transcript);
            insertVerdict(db, {
              attempt_id: attemptId,
              method: 'judge',
              result: v.result,
              justification: v.justification,
              judge_model: judge.model,
              rubric_hash: v.rubricHash,
            });
          } catch (e) {
            insertVerdict(db, {
              attempt_id: attemptId,
              method: 'judge',
              result: 'inconclusive',
              justification: `judge call failed: ${describeError(e)}`,
              judge_model: judge.model,
            });
          }
        }
      }

      done++;
      deps.onProgress?.({
        done,
        total: items.length,
        label: `${item.caseId} rep ${item.repetition}${error ? ' (error)' : ''}`,
      });
    });

    finishRun(db, runId);
    return runId;
  } finally {
    await target.close?.();
  }
}
