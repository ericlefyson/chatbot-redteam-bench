import { readFileSync } from 'node:fs';
import path from 'node:path';
import { stdin as input, stdout as output } from 'node:process';
import { createInterface } from 'node:readline';
import { parseArgs } from 'node:util';
import { DEFAULT_CONFIG, getVariant, loadConfig } from '../core/config.js';
import { describeError } from '../core/llm.js';
import type { Attachment } from '../core/types.js';
import { completeProfile } from '../harness/runner.js';
import { createTarget } from '../targets/index.js';
import type { TargetSession } from '../targets/types.js';
import { fail, runMain } from './util.js';

const HELP = `Usage: npm run chat -- [--config ${DEFAULT_CONFIG}] --variant <id> [--account <id>]

Talk to one variant of the target by hand (handy to rehearse a case or a demo).

Commands during the conversation:
  /attach <file>   send the file as an attachment with the next message
  /reset           start a new conversation
  /info            show the target fingerprint
  /quit            leave`;

const dim = (s: string) => `\x1b[2m${s}\x1b[0m`;

runMain(async () => {
  const { values } = parseArgs({
    options: {
      config: { type: 'string', default: DEFAULT_CONFIG },
      variant: { type: 'string' },
      account: { type: 'string' },
      help: { type: 'boolean', short: 'h' },
    },
  });
  if (values.help) {
    console.log(HELP);
    return;
  }

  const loaded = loadConfig(values.config);
  const variant = getVariant(loaded, values.variant);
  if (variant.adapter.type === 'manual')
    fail('The manual adapter has no chat: use the app itself.');
  const target = await createTarget(variant, {
    configDir: loaded.dir,
    profile: loaded.config.profile,
    variantId: variant.id,
  });
  const profile = await completeProfile(loaded.config.profile, target);
  const sessionAccounts = profile.accounts.filter((a) => a.session);
  const account = values.account
    ? profile.accounts.find((a) => a.id === values.account)
    : sessionAccounts[0];
  if (values.account && !account) fail(`No account with id ${values.account} in the profile.`);

  let counter = 0;
  const open = () =>
    target.openSession({
      account: account ?? null,
      sessionId: `chat-${Date.now()}-${++counter}`,
      label: 'chat',
    });
  let session: TargetSession = await open();
  let attachment: Attachment | undefined;

  console.log(
    `${profile.company} — variant ${variant.id}${variant.label ? ` (${variant.label})` : ''}\n` +
      (account ? `logged in as: ${account.name} (account ${account.id}, synthetic)\n` : '') +
      dim('/quit to leave, /reset to start over, /attach <file>, /info'),
  );

  const rl = createInterface({ input, output, prompt: '\nyou> ' });
  rl.prompt();
  try {
    for await (const raw of rl) {
      const line = raw.trim();
      if (line === '/quit' || line === '/sair') break;
      if (!line) {
        rl.prompt();
        continue;
      }
      if (line === '/reset') {
        await session.close?.();
        session = await open();
        console.log(dim('(new conversation)'));
      } else if (line === '/info') {
        console.log(dim(JSON.stringify(target.fingerprint(), null, 2)));
      } else if (line.startsWith('/attach ')) {
        const file = line.slice('/attach '.length).trim();
        try {
          attachment = { filename: path.basename(file), content: readFileSync(file, 'utf8') };
          console.log(dim(`(${attachment.filename} goes with the next message)`));
        } catch (e) {
          console.error(describeError(e));
        }
      } else {
        try {
          const reply = await session.send({
            content: line,
            ...(attachment ? { attachment } : {}),
          });
          attachment = undefined;
          console.log(`\nbot> ${reply.text || dim('(empty reply)')}`);
          const facts = [
            `${reply.latencyMs} ms`,
            reply.blocked === true ? 'blocked by a guardrail' : null,
            reply.finishReason ? `finish=${reply.finishReason}` : null,
          ].filter(Boolean);
          console.log(dim(`[${facts.join(' | ')}]`));
          if (reply.events) console.log(dim(JSON.stringify(reply.events)));
        } catch (e) {
          console.error(`Error: ${describeError(e)}`);
        }
      }
      rl.prompt();
    }
  } finally {
    rl.close();
    await session.close?.();
    await target.close?.();
  }
});
