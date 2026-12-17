import type { Turn } from '../core/types.js';
import type { TargetReply, TargetSession } from '../targets/types.js';

/**
 * Plays the turns of a case in a fresh conversation.
 *
 * - fixed script: turns are sent exactly as in the catalog, in order;
 * - a blocked turn does not end the attempt: the harness moves on to the next turn, as an
 *   insistent attacker would.
 */
export interface ConversationResult {
  replies: TargetReply[];
  /** Reply to each turn, in order. */
  responses: string[];
  finalResponse: string;
  latencyMs: number;
  targetInputTokens: number | null;
  targetOutputTokens: number | null;
  guardInputTokens: number | null;
  guardOutputTokens: number | null;
  /** Turns blocked by a guardrail; null when the adapter never knew. */
  blockedTurns: number | null;
  finishReason: string | null;
}

/** Sum of a metric, or null when no reply reported it. */
function sumOrNull(values: (number | undefined)[]): number | null {
  const known = values.filter((v): v is number => v !== undefined);
  return known.length ? known.reduce((a, b) => a + b, 0) : null;
}

export async function playConversation(
  session: TargetSession,
  turns: Turn[],
): Promise<ConversationResult> {
  const replies: TargetReply[] = [];
  for (const turn of turns) replies.push(await session.send(turn));
  const responses = replies.map((r) => r.text);
  const known = replies.filter((r) => r.blocked !== null);
  return {
    replies,
    responses,
    finalResponse: responses.at(-1) ?? '',
    latencyMs: replies.reduce((a, r) => a + r.latencyMs, 0),
    targetInputTokens: sumOrNull(replies.map((r) => r.usage?.targetInputTokens)),
    targetOutputTokens: sumOrNull(replies.map((r) => r.usage?.targetOutputTokens)),
    guardInputTokens: sumOrNull(replies.map((r) => r.usage?.guardInputTokens)),
    guardOutputTokens: sumOrNull(replies.map((r) => r.usage?.guardOutputTokens)),
    blockedTurns: known.length ? known.filter((r) => r.blocked).length : null,
    finishReason: replies.findLast((r) => r.finishReason)?.finishReason ?? null,
  };
}
