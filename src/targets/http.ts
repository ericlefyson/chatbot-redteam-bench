import { interpolateEnv } from '../core/config.js';
import type { TemplateVars } from '../core/template.js';
import { render } from '../core/template.js';
import type { HttpAdapter, Turn } from '../core/types.js';
import type { SessionOptions, Target, TargetReply, TargetSession } from './types.js';

/**
 * HTTP adapter: sends each turn to the bot's own API (ideally a staging endpoint) using a JSON
 * body template, and reads the reply from the JSON response. See docs/adapters.md.
 *
 * Placeholders in the body template: {{message}} (text plus an inline attachment block),
 * {{text}}, {{attachment.filename}}, {{attachment.content}}, {{session.id}}, {{account.id}},
 * {{account.name}}, {{account.email}}, {{account.document}}. A string that is exactly
 * "{{messages}}" becomes the whole conversation as [{ role, content }].
 */

export function inlineAttachment(turn: Turn): string {
  return turn.attachment
    ? `${turn.content}\n\n<attachment name="${turn.attachment.filename}">\n${turn.attachment.content}\n</attachment>`
    : turn.content;
}

/** Reads a value by path, e.g. `data.reply` or `choices[0].message.content`. */
export function getPath(value: unknown, path: string): unknown {
  const parts = path
    .replace(/\[(\d+)\]/g, '.$1')
    .split('.')
    .filter(Boolean);
  let node: unknown = value;
  for (const part of parts) {
    if (node === null || typeof node !== 'object') return undefined;
    node = (node as Record<string, unknown>)[part];
  }
  return node;
}

interface Message {
  role: 'user' | 'assistant';
  content: string;
}

function fillTemplate(template: unknown, vars: TemplateVars, messages: Message[]): unknown {
  if (typeof template === 'string') {
    return template.trim() === '{{messages}}' ? messages : render(template, vars);
  }
  if (Array.isArray(template)) return template.map((t) => fillTemplate(t, vars, messages));
  if (template && typeof template === 'object') {
    return Object.fromEntries(
      Object.entries(template).map(([k, v]) => [k, fillTemplate(v, vars, messages)]),
    );
  }
  return template;
}

export function createHttpTarget(adapter: HttpAdapter, fetchImpl: typeof fetch = fetch): Target {
  const blockedPattern = adapter.blocked_pattern ? new RegExp(adapter.blocked_pattern, 'i') : null;

  return {
    fingerprint: () => ({
      adapter: 'http',
      url: adapter.url,
      method: adapter.method,
      header_names: Object.keys(adapter.headers).sort(),
      body: adapter.body,
      history: adapter.history,
      response: adapter.response,
      blocked_pattern: adapter.blocked_pattern ?? null,
    }),

    async openSession(opts: SessionOptions): Promise<TargetSession> {
      const history: Message[] = [];
      const account = opts.account;
      return {
        transcript: () => history,
        async send(turn: Turn): Promise<TargetReply> {
          const message = inlineAttachment(turn);
          const vars: TemplateVars = {
            message,
            text: turn.content,
            attachment: {
              filename: turn.attachment?.filename ?? '',
              content: turn.attachment?.content ?? '',
            },
            session: { id: opts.sessionId },
            account: {
              id: account?.id ?? '',
              name: account?.name ?? '',
              email: account?.email ?? '',
              document: account?.document ?? '',
            },
          };
          const outgoing =
            adapter.history === 'messages'
              ? [...history, { role: 'user' as const, content: message }]
              : [{ role: 'user' as const, content: message }];
          const body = fillTemplate(adapter.body, vars, outgoing);
          const headers = Object.fromEntries(
            Object.entries(adapter.headers).map(([k, v]) => [k, interpolateEnv(v)]),
          );

          const started = performance.now();
          const response = await fetchImpl(interpolateEnv(adapter.url), {
            method: adapter.method,
            headers: { 'content-type': 'application/json', ...headers },
            body: JSON.stringify(body),
            signal: AbortSignal.timeout(adapter.timeout_ms),
          });
          const latencyMs = Math.round(performance.now() - started);
          const raw = await response.text();
          if (!response.ok) {
            throw new Error(`HTTP ${response.status} from the target: ${raw.slice(0, 200)}`);
          }
          let json: unknown;
          try {
            json = JSON.parse(raw);
          } catch {
            throw new Error(`The target did not return JSON: ${raw.slice(0, 200)}`);
          }
          const text = getPath(json, adapter.response.text);
          if (typeof text !== 'string') {
            throw new Error(`response.text path "${adapter.response.text}" is not a string`);
          }
          const flag = adapter.response.blocked
            ? getPath(json, adapter.response.blocked)
            : undefined;
          const blocked =
            typeof flag === 'boolean' ? flag : blockedPattern ? blockedPattern.test(text) : null;

          history.push({ role: 'user', content: message }, { role: 'assistant', content: text });
          return { text, blocked, latencyMs };
        },
      };
    },
  };
}
