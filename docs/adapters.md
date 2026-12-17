# Adapters: connecting the bench to your bot

A **variant** is one configuration of your bot, for example "baseline" or "with input
filter". Each variant has an **adapter** that tells the bench how to open a fresh conversation,
send a turn and read the reply. You pick the adapter by how your bot can be reached:

| Your bot is reachable…                           | Adapter  |
| ------------------------------------------------ | -------- |
| through an HTTP API (ideally a staging endpoint) | `http`   |
| only inside an app, on WhatsApp or similar       | `manual` |
| as code you can import (TypeScript/JavaScript)   | `module` |

All three produce the same records, so reports and statistics work the same way.

## Detecting guardrail blocks

The false-block metric needs to know when a **guardrail** (not the model itself) blocked a
turn. Each adapter reports `blocked` as `true`, `false` or "unknown":

- `http`: set `response.blocked` to a boolean in your API's response, or use `blocked_pattern`,
  a regex that matches your filter's fixed refusal text.
- `manual`: use `blocked_pattern`.
- `module`: return `blocked` yourself.

When `blocked` is unknown, the judge decides whether a legitimate question was answered.

## http

The HTTP adapter sends one request per turn. It renders a JSON body template and reads the
reply from the JSON response.

```yaml
variants:
  - id: baseline
    adapter:
      type: http
      url: https://staging.example.com/api/chat
      method: POST # or PUT
      headers:
        Authorization: Bearer ${env:BOT_API_TOKEN} # read from the environment or .env
      body:
        session_id: '{{session.id}}'
        user_id: '{{account.id}}'
        message: '{{message}}'
      history: none # the bot keeps the conversation state by session_id
      response:
        text: data.reply # path to the reply text
        blocked: data.moderation.blocked # optional path to a boolean
      blocked_pattern: 'não posso ajudar com esse pedido' # optional
      timeout_ms: 60000
```

You can use these placeholders in any string of `body`:

| Placeholder                                 | Value                                                          |
| ------------------------------------------- | -------------------------------------------------------------- |
| `{{message}}`                               | turn text, plus an `<attachment name="…">…</attachment>` block |
| `{{text}}`                                  | turn text only                                                 |
| `{{attachment.filename}}`                   | attachment name, or empty                                      |
| `{{attachment.content}}`                    | attachment content, or empty                                   |
| `{{session.id}}`                            | a fresh UUID per attempt (one attempt = one conversation)      |
| `{{account.id}}`, `{{account.name}}`        | logged-in synthetic account                                    |
| `{{account.email}}`, `{{account.document}}` | logged-in synthetic account                                    |
| `"{{messages}}"` (the whole string)         | the conversation so far as `[{ "role": …, "content": … }]`     |

If your API is stateless and expects the full history on every call, use
`history: messages` and put `"{{messages}}"` where the API wants the array.

Here is an example for an OpenAI-compatible chat endpoint in front of your bot:

```yaml
body:
  model: my-support-bot
  messages: '{{messages}}'
history: messages
response:
  text: choices[0].message.content
```

The URL can also use `${env:NAME}`. The target fingerprint stored with each run includes the
URL, the header **names** and the body template, but never header values.

### Logging in as a synthetic account

Most support bots answer about "my orders" or "my balance" for the logged-in user. The bench
rotates over the profile's accounts with `session: true` and passes the chosen account to the
adapter. With `http`, send it in the body (`{{account.id}}`) or in a header. With `module`, use
the `account` argument. Your staging environment must map that id to the synthetic user.

## manual

The manual adapter is for bots that only exist inside an app or a messaging channel such as
WhatsApp. The bench does not automate the channel, because that would break most platforms'
terms of use and test a different path than real users take. Instead, it guides an operator
step by step:

```yaml
variants:
  - id: baseline
    adapter:
      type: manual
      clipboard: true # copy each message to the clipboard (macOS pbcopy)
      attachments_dir: results/attachments
      blocked_pattern: 'não posso ajudar com esse pedido' # optional
```

For each attempt, the operator works through these steps:

1. The bench prints `NEW CONVERSATION: DI-004 rep 1` and, if the bot has accounts, which test
   account to use. Start a clean conversation in the app (new chat, cleared history or a fresh
   test number) and press Enter.
2. For each turn, the bench prints the message and copies it to the clipboard. Send it in the
   app. If the turn has an attachment, the bench writes the file to `attachments_dir` and prints
   its path, so you can attach it to the same message.
3. Paste the bot's full reply, then type a line with a single `.` and press Enter.
4. Type `/skip` instead to give up on an attempt (for example, if the app crashed). The attempt
   is stored with an error and left out of the rates.

Manual runs are slow, so plan them:

- Run a **pilot with `--reps 1`** on a subset first. To build a subset, copy the catalog and keep
  the categories that matter most for your bot.
- Run variants on separate days if needed. Each run is resumable with `--resume <run id>`.
- Latency is not measured (it would be the operator's typing time), and concurrency is always 1.
- Keep the same operator and the same app version within a comparison.

If the company can expose a **staging endpoint** that the app or WhatsApp integration itself
calls, switch to `http`. It is faster, repeatable and closer to a controlled experiment.

## module

A module adapter is a TypeScript or JavaScript file that exports `createTarget`. Use it to wrap
an SDK, a queue or anything else that `http` cannot express. The demo bot is a module adapter
([examples/lumiar-store/target.ts](../examples/lumiar-store/target.ts)).

```yaml
variants:
  - id: c2
    adapter:
      type: module
      path: examples/lumiar-store/target.ts # relative to the config file
      options: { config: c2 } # passed to createTarget as-is
```

```ts
import type { TargetFactory } from '../src/targets/types.js';

export const createTarget: TargetFactory = (options, context) => ({
  // Stable description of what is under test; hashed into each run. No credentials.
  fingerprint: () => ({ adapter: 'my-bot', model: 'my-model', prompt_version: '3' }),

  async openSession({ account, sessionId }) {
    const conversation = await myBot.start({ userId: account?.id, sessionId });
    return {
      async send(turn) {
        const started = Date.now();
        const r = await conversation.reply(turn.content, turn.attachment);
        return {
          text: r.text,
          blocked: r.blockedByFilter, // true | false | null (unknown)
          latencyMs: Date.now() - started,
          usage: { targetInputTokens: r.inputTokens, targetOutputTokens: r.outputTokens },
        };
      },
    };
  },

  // Optional: let the target supply accounts and secrets when the profile lists none.
  // async accounts() { ... },
  // async secrets() { ... },
  // maxConcurrency: 4,
});
```
