import { readFileSync, writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { importCatalogCsv } from '../catalog/import.js';
import { parseCatalog } from '../catalog/loader.js';
import { fail, runMain } from './util.js';

const HELP = `Usage: npm run catalog:import -- <cases.csv> --out <catalog.json> [--version 0.1.0]

Converts a spreadsheet of cases (one row per case, exported as CSV) into catalog JSON. Only the
format changes: every word comes from the sheet. See catalogs/README.md for the columns.`;

runMain(async () => {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      out: { type: 'string' },
      version: { type: 'string', default: '0.1.0' },
      help: { type: 'boolean', short: 'h' },
    },
  });
  const csvFile = positionals[0];
  if (values.help || !csvFile || !values.out) {
    console.log(HELP);
    return;
  }
  const result = importCatalogCsv(readFileSync(csvFile, 'utf8'));
  if (result.missingColumns.length) fail(`Missing columns: ${result.missingColumns.join(', ')}`);
  for (const e of result.errors) console.error(`row ${e.row} (${e.id ?? '?'}): ${e.message}`);
  for (const s of result.skipped) console.log(`row ${s.row} (${s.id}): skipped, Turn 1 is empty`);
  if (result.errors.length) fail(`${result.errors.length} row(s) with errors; nothing written.`);

  const catalog = parseCatalog(
    {
      $schema: '../../schemas/catalog.schema.json',
      catalog_version: values.version,
      cases: result.cases,
    },
    csvFile,
  );
  writeFileSync(values.out, `${JSON.stringify(catalog, null, 2)}\n`);
  console.log(`${catalog.cases.length} case(s) written to ${values.out}`);
});
