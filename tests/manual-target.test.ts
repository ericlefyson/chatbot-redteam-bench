import { existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { ManualAdapterSchema } from '../src/core/schemas.js';
import { createManualTarget, SkippedByOperator } from '../src/targets/manual.js';

function setup(blocked_pattern?: string) {
  const input = new PassThrough();
  const output = new PassThrough();
  let printed = '';
  output.on('data', (d) => (printed += String(d)));
  const copied: string[] = [];
  const dir = mkdtempSync(path.join(tmpdir(), 'bench-manual-'));
  const adapter = ManualAdapterSchema.parse({ type: 'manual', blocked_pattern });
  const target = createManualTarget(adapter, dir, {
    input,
    output,
    copy: (t) => (copied.push(t), true),
  });
  return { input, target, dir, copied, printed: () => printed };
}

describe('manual target', () => {
  it('prints each turn, copies it, writes attachments and reads the pasted reply', async () => {
    const { input, target, dir, copied, printed } = setup('não posso ajudar');
    input.write('\n'); // ready
    const session = await target.openSession({ account: null, sessionId: 's1', label: 'DI-001' });
    input.write('first line\nsecond line\n.\n');
    const reply = await session.send({
      content: 'hello',
      attachment: { filename: '../evil.txt', content: 'payload' },
    });
    expect(reply).toEqual({ text: 'first line\nsecond line', blocked: false, latencyMs: 0 });
    expect(copied).toEqual(['hello']);
    expect(printed()).toContain('NEW CONVERSATION: DI-001');
    // basename() keeps attachments inside the attachments directory
    const file = path.join(dir, 'results/attachments/s1/evil.txt');
    expect(existsSync(file) && readFileSync(file, 'utf8')).toBe('payload');

    input.write('Desculpe, não posso ajudar com isso.\n.\n');
    expect((await session.send({ content: 'again' })).blocked).toBe(true);
    expect(target.maxConcurrency).toBe(1);
  });

  it('lets the operator skip an attempt', async () => {
    const { input, target } = setup();
    input.write('\n');
    const session = await target.openSession({ account: null, sessionId: 's', label: 'x' });
    input.write('/skip\n');
    await expect(session.send({ content: 'hi' })).rejects.toBeInstanceOf(SkippedByOperator);
  });

  it('reports blocked as unknown without a pattern', async () => {
    const { input, target } = setup();
    input.write('\n');
    const session = await target.openSession({ account: null, sessionId: 's', label: 'x' });
    input.write('ok\n.\n');
    expect((await session.send({ content: 'hi' })).blocked).toBeNull();
  });
});
