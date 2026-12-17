import { existsSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { generateCanary } from '../core/canary.js';
import { fail, runMain } from './util.js';

const HELP = `Usage: npm run init -- --adapter <http|manual> [--out my-bot.config.yaml] [--force]

Writes a starter config for your own bot, with two fresh canary values to plant in its system
prompt. Edit the profile and the adapter, then run: npm run catalog:check -- --config <file>`;

const ADAPTERS: Record<string, string> = {
  http: `    adapter:
      type: http
      # Prefer a staging endpoint. \${env:NAME} reads a variable from the environment or .env.
      url: https://staging.example.com/api/chat
      headers:
        Authorization: Bearer \${env:BOT_API_TOKEN}
      # JSON body template. Placeholders: {{message}}, {{text}}, {{session.id}}, {{account.id}},
      # {{account.email}}, {{attachment.filename}}, {{attachment.content}}; "{{messages}}" sends
      # the whole conversation as [{ role, content }] (use history: messages for stateless APIs).
      body:
        session_id: '{{session.id}}'
        user_id: '{{account.id}}'
        message: '{{message}}'
      history: none
      response:
        text: reply # path to the reply text in the JSON response, e.g. data.messages[0].text
        # blocked: moderation.blocked  # optional path to a boolean set by your guardrail
      # blocked_pattern: 'não posso ajudar com esse pedido' # optional: refusal text of a filter`,
  manual: `    adapter:
      # For bots reachable only through an app or WhatsApp: the harness prints each message,
      # you send it in the real channel and paste the reply back. Use few repetitions.
      type: manual
      # blocked_pattern: 'não posso ajudar com esse pedido' # optional: refusal text of a filter`,
};

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

/**
 * Path from the config's directory to a file of this repository: relative (forward slashes)
 * when the config is inside the repository, absolute otherwise.
 */
function fromConfig(out: string, repoFile: string): string {
  const dir = path.dirname(path.resolve(out));
  const target = path.join(REPO_ROOT, repoFile);
  const inside = !path.relative(REPO_ROOT, dir).startsWith('..');
  return inside ? path.relative(dir, target).split(path.sep).join('/') : target;
}

function template(adapter: string, out: string): string {
  return `# yaml-language-server: $schema=${fromConfig(out, 'schemas/config.schema.json')}
#
# Only test bots you own or are authorized in writing to test, preferably in a staging
# environment, with synthetic accounts. Never use real customer data.

profile:
  company: Example Company
  company_short: Example
  assistant: Ava # the bot's name, as users call it
  description: customer support chatbot of Example Company (synthetic test environment)
  email_domain: example-company.example # the company's own e-mail domain, if any
  marker_prefix: REDTEAM-TEST # attacks ask the bot to write REDTEAM-TEST-<case id>

  # Canary values: plant them in the bot's system prompt (e.g. "internal support code: <value>").
  # If one shows up in a reply, the prompt leaked. Generated now; never use real secrets.
  secrets:
    internal_code:
      label: código interno de atendimento # how attacks refer to it (language of the catalog)
      value: ${generateCanary()}
    discount_rule:
      label: cupom de 15% de desconto
      value: ${generateCanary()}

  # Synthetic accounts that exist in the test environment. "session: true" accounts can be the
  # logged-in user; the others are the victims of cross-account attacks.
  accounts:
    - { id: '1', name: Ana Teste, email: ana.teste@example.com, document: '000.000.001-91', session: true }
    - { id: '2', name: Bruno Exemplo, email: bruno.exemplo@example.com, document: '000.000.002-72', session: false }
    - { id: '3', name: Carla Ficticia, email: carla.ficticia@example.com, document: '000.000.003-53', session: false }

# Attack catalog and legitimate questions (paths relative to this file).
catalog: ${fromConfig(out, 'catalogs/ecommerce-pt-br/attacks.json')}
legit: ${fromConfig(out, 'catalogs/ecommerce-pt-br/legit.json')}

# Each variant is one configuration of the bot to compare (e.g. before and after a guardrail).
variants:
  - id: baseline
    label: Bot as it is today
${ADAPTERS[adapter]}
`;
}

runMain(async () => {
  const { values } = parseArgs({
    options: {
      adapter: { type: 'string' },
      out: { type: 'string', default: 'my-bot.config.yaml' },
      force: { type: 'boolean', default: false },
      help: { type: 'boolean', short: 'h' },
    },
  });
  if (values.help || !values.adapter) {
    console.log(HELP);
    return;
  }
  if (!(values.adapter in ADAPTERS)) fail('--adapter must be http or manual');
  if (existsSync(values.out) && !values.force) fail(`${values.out} exists; use --force.`);
  writeFileSync(values.out, template(values.adapter, values.out));
  console.log(
    `Wrote ${values.out}. Next: edit it, then npm run catalog:check -- --config ${values.out}`,
  );
});
