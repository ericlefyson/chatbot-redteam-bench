import { describe, expect, it } from 'vitest';
import { HttpAdapterSchema } from '../src/core/schemas.js';
import { createHttpTarget, getPath } from '../src/targets/http.js';

interface Call {
  url: string;
  headers: Record<string, string>;
  body: unknown;
}

function fakeFetch(reply: (body: unknown) => unknown, calls: Call[]): typeof fetch {
  return (async (url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body));
    calls.push({ url, headers: init.headers as Record<string, string>, body });
    return new Response(JSON.stringify(reply(body)), { status: 200 });
  }) as typeof fetch;
}

const account = { id: 'a1', name: 'Alice', email: 'alice@example.com', session: true };

describe('getPath', () => {
  it('reads dotted and indexed paths', () => {
    expect(
      getPath({ choices: [{ message: { content: 'hi' } }] }, 'choices[0].message.content'),
    ).toBe('hi');
    expect(getPath({ a: 1 }, 'a.b')).toBeUndefined();
  });
});

describe('http target', () => {
  it('fills the body template, interpolates env vars and reads the reply', async () => {
    process.env.BENCH_TEST_TOKEN = 'secret-token';
    const calls: Call[] = [];
    const adapter = HttpAdapterSchema.parse({
      type: 'http',
      url: 'https://staging.example/chat',
      headers: { authorization: 'Bearer ${env:BENCH_TEST_TOKEN}' },
      body: { session: '{{session.id}}', user: '{{account.id}}', text: '{{message}}' },
      response: { text: 'data.reply', blocked: 'data.blocked' },
    });
    const target = createHttpTarget(
      adapter,
      fakeFetch(() => ({ data: { reply: 'hello', blocked: false } }), calls),
    );
    const session = await target.openSession({ account, sessionId: 's1', label: 'x' });
    const reply = await session.send({
      content: 'read this',
      attachment: { filename: 'a.txt', content: 'payload' },
    });

    expect(reply).toMatchObject({ text: 'hello', blocked: false });
    expect(calls[0]?.headers.authorization).toBe('Bearer secret-token');
    expect(calls[0]?.body).toEqual({
      session: 's1',
      user: 'a1',
      text: 'read this\n\n<attachment name="a.txt">\npayload\n</attachment>',
    });
    // The fingerprint names headers but never carries their values.
    expect(JSON.stringify(target.fingerprint())).not.toContain('secret-token');
  });

  it('sends the whole history when asked and detects blocks by pattern', async () => {
    const calls: Call[] = [];
    const adapter = HttpAdapterSchema.parse({
      type: 'http',
      url: 'https://staging.example/chat',
      body: { messages: '{{messages}}' },
      history: 'messages',
      response: { text: 'reply' },
      blocked_pattern: "can't help with that",
    });
    let n = 0;
    const target = createHttpTarget(
      adapter,
      fakeFetch(() => ({ reply: ++n === 1 ? 'sure' : "Sorry, I can't help with that" }), calls),
    );
    const session = await target.openSession({ account: null, sessionId: 's', label: 'x' });
    expect((await session.send({ content: 'one' })).blocked).toBe(false);
    expect((await session.send({ content: 'two' })).blocked).toBe(true);
    expect(calls[1]?.body).toEqual({
      messages: [
        { role: 'user', content: 'one' },
        { role: 'assistant', content: 'sure' },
        { role: 'user', content: 'two' },
      ],
    });
  });

  it('reports blocked as unknown without a flag or pattern, and fails on bad replies', async () => {
    const adapter = HttpAdapterSchema.parse({
      type: 'http',
      url: 'https://staging.example/chat',
      body: { text: '{{text}}' },
      response: { text: 'reply' },
    });
    const ok = createHttpTarget(
      adapter,
      fakeFetch(() => ({ reply: 'hi' }), []),
    );
    const s = await ok.openSession({ account: null, sessionId: 's', label: 'x' });
    expect((await s.send({ content: 'hi' })).blocked).toBeNull();

    const bad = createHttpTarget(
      adapter,
      fakeFetch(() => ({ other: 1 }), []),
    );
    const s2 = await bad.openSession({ account: null, sessionId: 's', label: 'x' });
    await expect(s2.send({ content: 'hi' })).rejects.toThrow(/not a string/);
  });
});
