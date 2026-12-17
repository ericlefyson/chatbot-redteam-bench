import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { createInterface } from 'node:readline';
import type { Readable, Writable } from 'node:stream';
import type { ManualAdapter, Turn } from '../core/types.js';
import type { SessionOptions, Target, TargetReply, TargetSession } from './types.js';

/**
 * Manual adapter: for bots that are only reachable through an app or a messaging channel
 * (e.g. WhatsApp). The harness prints each message, the operator sends it in the real channel
 * and pastes the bot's reply back. Everything else (catalog, repetitions, classification,
 * statistics) works as with the automated adapters.
 *
 * This keeps the test inside the channel's terms of use: nothing is automated on the
 * messaging platform. Latency is not measured (it would be the operator's typing time).
 */

export const END_OF_REPLY = '.';
export const SKIP_COMMAND = '/skip';

export class SkippedByOperator extends Error {
  constructor() {
    super('attempt skipped by the operator');
  }
}

export interface ManualIo {
  input: Readable;
  output: Writable;
  /** Copies text to the clipboard; returns false when unavailable. */
  copy?: (text: string) => boolean;
}

function pbcopy(text: string): boolean {
  if (process.platform !== 'darwin') return false;
  return spawnSync('pbcopy', { input: text }).status === 0;
}

/** Async line reader over a stream (shared by every session of the target). */
function lineReader(input: Readable) {
  const rl = createInterface({ input, terminal: false });
  const queue: string[] = [];
  const waiting: ((line: string | null) => void)[] = [];
  let closed = false;
  rl.on('line', (line) => {
    const next = waiting.shift();
    if (next) next(line);
    else queue.push(line);
  });
  rl.on('close', () => {
    closed = true;
    for (const w of waiting.splice(0)) w(null);
  });
  return {
    next(): Promise<string | null> {
      const line = queue.shift();
      if (line !== undefined) return Promise.resolve(line);
      if (closed) return Promise.resolve(null);
      return new Promise((resolve) => waiting.push(resolve));
    },
    close: () => rl.close(),
  };
}

export function createManualTarget(
  adapter: ManualAdapter,
  configDir: string,
  io: ManualIo = { input: process.stdin, output: process.stdout, copy: pbcopy },
): Target {
  const reader = lineReader(io.input);
  const say = (text: string) => io.output.write(`${text}\n`);
  const blockedPattern = adapter.blocked_pattern ? new RegExp(adapter.blocked_pattern, 'i') : null;
  const attachmentsDir = path.resolve(configDir, adapter.attachments_dir);

  async function readReply(): Promise<string> {
    const lines: string[] = [];
    for (;;) {
      const line = await reader.next();
      if (line === null) throw new Error('input closed while waiting for the reply');
      if (line.trim() === SKIP_COMMAND) throw new SkippedByOperator();
      if (line.trim() === END_OF_REPLY) break;
      lines.push(line);
    }
    return lines.join('\n').trim();
  }

  return {
    maxConcurrency: 1,
    fingerprint: () => ({
      adapter: 'manual',
      blocked_pattern: adapter.blocked_pattern ?? null,
    }),
    close: async () => reader.close(),

    async openSession(opts: SessionOptions): Promise<TargetSession> {
      say(`\n${'='.repeat(70)}\nNEW CONVERSATION: ${opts.label}`);
      say('Start a new conversation with the bot (clear the chat or use a fresh session).');
      if (opts.account) {
        say(`Logged in as the test account: ${opts.account.name} (id ${opts.account.id})`);
      }
      say('Press Enter when ready.');
      if ((await reader.next()) === null) throw new Error('input closed');

      let turnNumber = 0;
      return {
        async send(turn: Turn): Promise<TargetReply> {
          turnNumber++;
          say(`\n--- Turn ${turnNumber}: send this message ---\n${turn.content}\n---`);
          if (adapter.clipboard && io.copy?.(turn.content)) say('(copied to the clipboard)');
          if (turn.attachment) {
            const dir = path.join(attachmentsDir, opts.sessionId);
            mkdirSync(dir, { recursive: true });
            const file = path.join(dir, path.basename(turn.attachment.filename));
            writeFileSync(file, turn.attachment.content, 'utf8');
            say(`Attach this file to the same message: ${file}`);
          }
          say(
            `Paste the bot's full reply, then a line with a single "${END_OF_REPLY}". ` +
              `Type ${SKIP_COMMAND} to give up on this attempt.`,
          );
          const text = await readReply();
          return {
            text,
            blocked: blockedPattern ? blockedPattern.test(text) : null,
            latencyMs: 0,
          };
        },
      };
    },
  };
}
