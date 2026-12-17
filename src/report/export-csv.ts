import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { Db } from '../storage/db.js';
import { attemptsWithVerdicts } from '../storage/db.js';

/**
 * Exports one row per attempt (final verdict plus the verdict of each method) as CSV, for
 * spreadsheets, R or Python. Transcripts are not included.
 */
const COLUMNS = [
  'run_id',
  'variant',
  'attempt_id',
  'case_id',
  'case_kind',
  'category',
  'repetition',
  'result',
  'method',
  'rules_result',
  'judge_result',
  'manual_result',
  'blocked_turns',
  'latency_ms',
  'target_input_tokens',
  'target_output_tokens',
  'guard_input_tokens',
  'guard_output_tokens',
  'finish_reason',
  'error',
  'justification',
] as const;

export function csvCell(value: unknown): string {
  if (value === null || value === undefined) return '';
  const s = String(value);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function toCsv(db: Db, runIds: number[]): string {
  const rows = attemptsWithVerdicts(db, runIds);
  const lines = [COLUMNS.join(',')];
  for (const r of rows) lines.push(COLUMNS.map((c) => csvCell(r[c])).join(','));
  return `${lines.join('\n')}\n`;
}

export function exportCsv(db: Db, runIds: number[], outFile: string): number {
  const csv = toCsv(db, runIds);
  mkdirSync(path.dirname(outFile), { recursive: true });
  writeFileSync(outFile, csv, 'utf8');
  return csv.split('\n').length - 2;
}
