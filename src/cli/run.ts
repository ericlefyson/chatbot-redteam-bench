import { parseArgs } from 'node:util';
import { DEFAULT_CONFIG, getVariant, loadConfig } from '../core/config.js';
import { loadEnv } from '../core/env.js';
import { createClient } from '../core/llm.js';
import { runCatalog } from '../harness/runner.js';
import { openDb } from '../storage/db.js';
import { fail, positiveInt, runMain } from './util.js';

const HELP = `Usage: npm run run -- [--config ${DEFAULT_CONFIG}] --variant <id> [options]

Plays the catalog of the config against one variant of the target and stores every attempt.

Options:
  --reps <n>          repetitions per case (default 3)
  --no-legit          skip the legitimate questions (no false-block measurement)
  --no-judge          do not call the LLM judge (inconclusive verdicts stay inconclusive)
  --concurrency <n>   parallel conversations (default 2; the manual adapter always uses 1)
  --resume <runId>    resume an interrupted run
  --notes <text>      note stored in runs.notes`;

runMain(async () => {
  const { values } = parseArgs({
    options: {
      config: { type: 'string', default: DEFAULT_CONFIG },
      variant: { type: 'string' },
      reps: { type: 'string', default: '3' },
      'no-legit': { type: 'boolean', default: false },
      'no-judge': { type: 'boolean', default: false },
      concurrency: { type: 'string', default: '2' },
      resume: { type: 'string' },
      notes: { type: 'string' },
      help: { type: 'boolean', short: 'h' },
    },
  });
  if (values.help) {
    console.log(HELP);
    return;
  }

  const loaded = loadConfig(values.config);
  const variant = getVariant(loaded, values.variant);
  const env = loadEnv();
  const useJudge = !values['no-judge'];
  if (useJudge && !env.hasApiKey)
    fail('ANTHROPIC_API_KEY is missing (the judge needs it), or pass --no-judge.');

  const db = openDb(env.dbPath);
  try {
    const runId = await runCatalog(
      {
        variant,
        repetitions: positiveInt(values.reps, '--reps'),
        includeLegit: !values['no-legit'],
        useJudge,
        concurrency: positiveInt(values.concurrency, '--concurrency'),
        ...(values.resume ? { resumeRunId: positiveInt(values.resume, '--resume') } : {}),
        ...(values.notes ? { notes: values.notes } : {}),
      },
      {
        db,
        loaded,
        env,
        ...(useJudge ? { client: createClient() } : {}),
        onProgress:
          variant.adapter.type === 'manual'
            ? ({ done, total }) => console.log(`\n[${done}/${total} attempts done]`)
            : ({ done, total, label }) =>
                process.stdout.write(`\r[${done}/${total}] ${label}`.padEnd(60)),
      },
    );
    console.log(`\nRun ${runId} finished. See: npm run report -- --runs ${runId}`);
  } finally {
    db.close();
  }
});
