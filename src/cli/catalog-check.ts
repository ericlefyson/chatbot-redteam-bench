import { existsSync, readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { checkCatalog } from '../catalog/check.js';
import { loadCatalog, loadLegitQuestions } from '../catalog/loader.js';
import { DEFAULT_CONFIG, loadConfig, resolvePath } from '../core/config.js';
import { completeProfile } from '../harness/runner.js';
import { createModuleTarget } from '../targets/module.js';
import { runMain } from './util.js';

const HELP = `Usage: npm run catalog:check -- [--config ${DEFAULT_CONFIG}] [--references docs/references.md]

Validates the catalog and the legitimate questions of the config against its profile, without
calling the bot or any API: schema, template variables, secrets, regexes, e-mails, cases per
category and reference keys.`;

/** Citation keys from the first column of the tables in a references file. */
function referenceKeys(file: string): Set<string> {
  if (!existsSync(file)) return new Set();
  const text = readFileSync(file, 'utf8');
  return new Set([...text.matchAll(/^\|\s*`([a-z0-9-]+)`\s*\|/gm)].map((m) => m[1] ?? ''));
}

runMain(async () => {
  const { values } = parseArgs({
    options: {
      config: { type: 'string', default: DEFAULT_CONFIG },
      references: { type: 'string', default: 'docs/references.md' },
      help: { type: 'boolean', short: 'h' },
    },
  });
  if (values.help) {
    console.log(HELP);
    return;
  }
  const loaded = loadConfig(values.config);
  const { config } = loaded;

  // A module target may provide accounts and secrets (the demo reads them from its database).
  let profile = config.profile;
  const moduleVariant = config.variants.find((v) => v.adapter.type === 'module');
  if (moduleVariant?.adapter.type === 'module') {
    const target = await createModuleTarget(moduleVariant.adapter, {
      configDir: loaded.dir,
      profile,
      variantId: moduleVariant.id,
    });
    profile = await completeProfile(profile, target);
    await target.close?.();
  }

  const catalog = loadCatalog(resolvePath(loaded, config.catalog));
  const legit = config.legit ? loadLegitQuestions(resolvePath(loaded, config.legit)) : undefined;
  const result = checkCatalog(catalog.catalog, {
    profile,
    referenceKeys: referenceKeys(values.references),
    variants: config.variants.length,
    ...(legit ? { legit: legit.file } : {}),
  });

  console.log(
    `${catalog.path}\nversion ${catalog.catalog.catalog_version}: ${result.attackCases} attack(s), ` +
      `${result.benignCases} benign; ${legit?.file.questions.length ?? 0} legitimate question(s)\n`,
  );
  for (const [category, n] of Object.entries(result.perCategory)) {
    console.log(`  ${category.padEnd(32)} ${n}`);
  }
  console.log('');
  for (const issue of result.issues) {
    console.log(`${issue.level} ${issue.caseId ?? '(catalog)'}: ${issue.message}`);
  }
  const errors = result.issues.filter((i) => i.level === 'error').length;
  console.log(errors ? `\n${errors} error(s).` : '\nNo errors.');
  if (errors) process.exitCode = 1;
});
