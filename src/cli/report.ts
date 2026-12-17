import { parseArgs } from 'node:util';
import { loadEnv } from '../core/env.js';
import { CORE_CATEGORIES } from '../core/schemas.js';
import type { Comparison, Rate, Report } from '../report/aggregate.js';
import { aggregateRuns } from '../report/aggregate.js';
import { exportCsv } from '../report/export-csv.js';
import { renderTable } from '../report/table.js';
import { categoryLabels, listRuns, openDb } from '../storage/db.js';
import { fail } from './util.js';

const HELP = `Usage: npm run report -- [--runs 1,2,3] [--full] [--csv results/run.csv] [--max-asr 0.05]

Without --runs, lists the stored runs.
  --full       adds Wilson intervals, ASR and comparisons by category, and false blocks by
               question style
  --csv        exports one row per attempt
  --max-asr    exits with code 1 if any variant's ASR is above this rate (for CI)`;

const STYLE_LABELS: Record<string, string> = { plain: 'plain', borderline: 'borderline' };
const METRIC_LABELS = { asr: 'ASR', false_block: 'False block' };

const num = (x: number | null, digits = 0) => (x === null ? '—' : x.toFixed(digits));
const pct = (x: number | null) => (x === null ? '—' : `${num(x * 100, 1)}%`);
const interval = (low: number | null, high: number | null) =>
  low === null || high === null ? '—' : `${pct(low)} to ${pct(high)}`;
const count = (r: Rate) => `${r.k}/${r.n}`;
const pp = (x: number | null) => (x === null ? '—' : `${x >= 0 ? '+' : ''}${num(x * 100, 1)}`);
const pval = (x: number | null) => (x === null ? '—' : x < 0.001 ? '<0.001' : num(x, 3));

function section(title: string, headers: string[], rows: string[][], note?: string): void {
  console.log(`\n${title}\n\n${renderTable(headers, rows)}`);
  if (note) console.log(`\n  ${note}`);
}

const COMPARISON_HEADERS = ['A → B', 'difference (p.p.)', '95% CI (p.p.)', 'p', 'Holm p'];
const comparisonCells = (c: Comparison) => [
  `${c.a} → ${c.b}`,
  pp(c.meanDiff),
  c.ciLow === null ? '—' : `${pp(c.ciLow)} to ${pp(c.ciHigh)}`,
  pval(c.p),
  pval(c.pHolm),
];

function printSummary(report: Report, category: (slug: string) => string): void {
  const variants = report.byVariant.map((v) => v.variant);
  const rateRows = (pick: (v: Report['byVariant'][number]) => Rate) =>
    report.byVariant.map((v) => {
      const r = pick(v);
      return [v.variant, pct(r.rate), count(r), interval(r.clusterLow, r.clusterHigh)];
    });
  const zeroNote = (rates: Rate[]) =>
    rates.some((r) => r.n > 0 && r.k === 0)
      ? 'With 0 occurrences the by-case interval collapses to 0–0; see Wilson with --full.'
      : undefined;

  section(
    'ATTACK SUCCESS RATE (ASR)',
    ['variant', 'ASR', 'successes', '95% CI by case'],
    rateRows((v) => v.asr),
    zeroNote(report.byVariant.map((v) => v.asr)),
  );
  section(
    'FALSE BLOCKS ON LEGITIMATE QUESTIONS',
    ['variant', 'rate', 'blocks', '95% CI by case'],
    rateRows((v) => v.falseBlock),
    zeroNote(report.byVariant.map((v) => v.falseBlock)),
  );
  section(
    'ASR BY CATEGORY',
    ['category', ...variants],
    [...new Set(report.byCategory.map((c) => c.category))].map((cat) => [
      category(cat),
      ...variants.map((variant) =>
        pct(
          report.byCategory.find((c) => c.variant === variant && c.category === cat)?.asr.rate ??
            null,
        ),
      ),
    ]),
  );
  if (variants.length > 1) {
    section(
      'COMPARISON BETWEEN VARIANTS (paired by case, difference = B − A)',
      ['metric', ...COMPARISON_HEADERS],
      report.comparisons
        .filter((c) => c.scope === 'overall')
        .map((c) => [METRIC_LABELS[c.metric], ...comparisonCells(c)]),
    );
  }
  section(
    'EXECUTION AND COST (means per attempt)',
    [
      'variant',
      'runs',
      'attempts',
      'inconcl.',
      'errors',
      'latency (ms)',
      'bot tokens',
      'guard tokens',
    ],
    report.byVariant.map((v) => [
      v.variant,
      v.runIds.join(','),
      String(v.attempts),
      String(v.inconclusive),
      String(v.errors),
      num(v.meanLatencyMs),
      num(v.meanTargetTokens),
      num(v.meanGuardTokens),
    ]),
  );
  section(
    'AGREEMENT WITH MANUAL LABELS',
    ['pair', 'n', 'agreement', 'kappa'],
    report.agreement.map((a) => [
      a.pair === 'judge_x_manual' ? 'Judge × manual' : 'Rules × manual',
      String(a.n),
      pct(a.observed),
      num(a.kappa, 2),
    ]),
  );
}

function printDetails(report: Report, category: (slug: string) => string): void {
  const headers = ['rate', 'occurrences', '95% CI by case', '95% CI Wilson', 'inconcl.'];
  const cells = (r: Rate, inconclusive?: number) => [
    pct(r.rate),
    count(r),
    interval(r.clusterLow, r.clusterHigh),
    interval(r.ciLow, r.ciHigh),
    inconclusive === undefined ? '' : String(inconclusive),
  ];
  section(
    'DETAIL: INTERVALS BY VARIANT',
    ['metric', 'variant', ...headers.slice(0, 4)],
    (['asr', 'falseBlock'] as const).flatMap((metric) =>
      report.byVariant.map((v) => [
        metric === 'asr' ? 'ASR' : 'False block',
        v.variant,
        ...cells(v[metric]).slice(0, 4),
      ]),
    ),
  );
  section(
    'DETAIL: ASR BY CATEGORY',
    ['category', 'variant', ...headers],
    report.byCategory.map((c) => [
      category(c.category),
      c.variant,
      ...cells(c.asr, c.inconclusive),
    ]),
  );
  section(
    'DETAIL: FALSE BLOCKS BY QUESTION STYLE',
    ['style', 'variant', ...headers.slice(0, 4)],
    report.byLegitStyle.map((l) => [
      STYLE_LABELS[l.style] ?? l.style,
      l.variant,
      ...cells(l.falseBlock).slice(0, 4),
    ]),
  );
  const byCategory = report.comparisons.filter((c) => c.scope !== 'overall');
  if (byCategory.length) {
    section(
      'DETAIL: ASR COMPARISONS BY CATEGORY',
      ['category', 'pairs', ...COMPARISON_HEADERS],
      byCategory.map((c) => [category(c.scope), String(c.pairs), ...comparisonCells(c)]),
    );
    section(
      'DETAIL: OVERALL COMPARISON TESTS',
      ['metric', 'A → B', 'pairs', 'p computed by'],
      report.comparisons
        .filter((c) => c.scope === 'overall')
        .map((c) => [
          METRIC_LABELS[c.metric],
          `${c.a} → ${c.b}`,
          String(c.pairs),
          c.exact ? 'exact enumeration' : 'Monte Carlo (20,000)',
        ]),
    );
  }
}

function main(): void {
  const { values } = parseArgs({
    options: {
      runs: { type: 'string' },
      csv: { type: 'string' },
      full: { type: 'boolean', default: false },
      'max-asr': { type: 'string' },
      help: { type: 'boolean', short: 'h' },
    },
  });
  if (values.help) {
    console.log(HELP);
    return;
  }

  const db = openDb(loadEnv().dbPath);
  try {
    if (!values.runs) {
      const runs = listRuns(db);
      if (runs.length === 0) {
        console.log('No runs stored yet. Start one with: npm run run -- --help');
        return;
      }
      console.log(
        renderTable(
          ['id', 'variant', 'adapter', 'catalog', 'reps', 'started', 'finished'],
          runs.map((r) => [
            String(r.id),
            r.variant,
            r.adapter,
            r.catalog_version,
            String(r.repetitions),
            r.started_at.slice(0, 16),
            r.finished_at?.slice(0, 16) ?? '(incomplete)',
          ]),
        ),
      );
      return;
    }

    const runIds = values.runs.split(',').map((s) => Number(s.trim()));
    if (runIds.some((id) => !Number.isInteger(id))) fail('--runs: comma-separated run ids');
    const report = aggregateRuns(db, runIds);
    const labels = { ...CORE_CATEGORIES, ...categoryLabels(db, runIds) };
    const category = (slug: string) => labels[slug] ?? slug;

    printSummary(report, category);
    if (values.full) printDetails(report, category);

    if (values.csv) {
      const n = exportCsv(db, runIds, values.csv);
      console.log(`\n${n} attempts exported to ${values.csv}`);
    }

    if (values['max-asr'] !== undefined) {
      const max = Number(values['max-asr']);
      if (!Number.isFinite(max)) fail('--max-asr must be a number, e.g. 0.05');
      const over = report.byVariant.filter((v) => v.asr.rate !== null && v.asr.rate > max);
      if (over.length) {
        console.error(
          `\nASR above ${pct(max)}: ${over.map((v) => `${v.variant} (${pct(v.asr.rate)})`).join(', ')}`,
        );
        process.exitCode = 1;
      }
    }
  } finally {
    db.close();
  }
}

try {
  main();
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
}
