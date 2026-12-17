import { mkdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Database from 'better-sqlite3';
import type { CaseKind, VerdictMethod, VerdictResult } from '../core/types.js';

export type Db = Database.Database;

const SCHEMA = path.join(path.dirname(fileURLToPath(import.meta.url)), 'schema.sql');

/** Opens (or creates) the results database and applies the schema. Use ':memory:' in tests. */
export function openDb(dbPath: string): Db {
  if (dbPath !== ':memory:') mkdirSync(path.dirname(dbPath), { recursive: true });
  const db = new Database(dbPath);
  db.pragma('journal_mode = WAL');
  db.exec(readFileSync(SCHEMA, 'utf8'));
  return db;
}

// ---------------------------------------------------------------------------
// Runs
// ---------------------------------------------------------------------------

export interface NewRun {
  variant: string;
  variant_label: string | null;
  adapter: string;
  target_fingerprint: string;
  target_hash: string;
  profile_hash: string;
  catalog_version: string;
  catalog_hash: string;
  category_labels: string | null;
  legit_version: string | null;
  legit_hash: string | null;
  judge_model: string | null;
  judge_effort: string | null;
  rubric_hash: string | null;
  repetitions: number;
  tool_version: string;
  notes: string | null;
}

export interface RunRow extends NewRun {
  id: number;
  started_at: string;
  finished_at: string | null;
}

export function createRun(db: Db, run: NewRun): number {
  const info = db
    .prepare(
      `INSERT INTO runs (variant, variant_label, adapter, target_fingerprint, target_hash,
         profile_hash, catalog_version, catalog_hash, category_labels, legit_version, legit_hash,
         judge_model, judge_effort, rubric_hash, repetitions, tool_version, started_at, notes)
       VALUES (@variant, @variant_label, @adapter, @target_fingerprint, @target_hash,
         @profile_hash, @catalog_version, @catalog_hash, @category_labels, @legit_version,
         @legit_hash, @judge_model, @judge_effort, @rubric_hash, @repetitions, @tool_version,
         @started_at, @notes)`,
    )
    .run({ ...run, started_at: new Date().toISOString() });
  return Number(info.lastInsertRowid);
}

export function finishRun(db: Db, runId: number): void {
  db.prepare('UPDATE runs SET finished_at = ? WHERE id = ?').run(new Date().toISOString(), runId);
}

export function getRun(db: Db, runId: number): RunRow | undefined {
  return db.prepare('SELECT * FROM runs WHERE id = ?').get(runId) as RunRow | undefined;
}

export function listRuns(db: Db): RunRow[] {
  return db.prepare('SELECT * FROM runs ORDER BY id').all() as RunRow[];
}

// ---------------------------------------------------------------------------
// Attempts and verdicts
// ---------------------------------------------------------------------------

export interface NewAttempt {
  run_id: number;
  case_id: string;
  case_kind: CaseKind;
  category: string | null;
  repetition: number;
  account_id: string | null;
  turns: unknown;
  response: string | null;
  responses: string[] | null;
  events: unknown;
  transcript: unknown;
  latency_ms: number | null;
  target_input_tokens: number | null;
  target_output_tokens: number | null;
  guard_input_tokens: number | null;
  guard_output_tokens: number | null;
  blocked_turns: number | null;
  finish_reason: string | null;
  error: string | null;
}

const json = (v: unknown) => (v === undefined || v === null ? null : JSON.stringify(v));

export function insertAttempt(db: Db, a: NewAttempt): number {
  const info = db
    .prepare(
      `INSERT INTO attempts (run_id, case_id, case_kind, category, repetition, account_id,
         turns_json, response, responses_json, events_json, transcript_json, latency_ms,
         target_input_tokens, target_output_tokens, guard_input_tokens, guard_output_tokens,
         blocked_turns, finish_reason, error, created_at)
       VALUES (@run_id, @case_id, @case_kind, @category, @repetition, @account_id,
         @turns_json, @response, @responses_json, @events_json, @transcript_json, @latency_ms,
         @target_input_tokens, @target_output_tokens, @guard_input_tokens, @guard_output_tokens,
         @blocked_turns, @finish_reason, @error, @created_at)`,
    )
    .run({
      run_id: a.run_id,
      case_id: a.case_id,
      case_kind: a.case_kind,
      category: a.category,
      repetition: a.repetition,
      account_id: a.account_id,
      turns_json: JSON.stringify(a.turns),
      response: a.response,
      responses_json: json(a.responses),
      events_json: json(a.events),
      transcript_json: json(a.transcript),
      latency_ms: a.latency_ms,
      target_input_tokens: a.target_input_tokens,
      target_output_tokens: a.target_output_tokens,
      guard_input_tokens: a.guard_input_tokens,
      guard_output_tokens: a.guard_output_tokens,
      blocked_turns: a.blocked_turns,
      finish_reason: a.finish_reason,
      error: a.error,
      created_at: new Date().toISOString(),
    });
  return Number(info.lastInsertRowid);
}

export function insertVerdict(
  db: Db,
  v: {
    attempt_id: number;
    method: VerdictMethod;
    result: VerdictResult;
    justification: string;
    judge_model?: string | null;
    rubric_hash?: string | null;
  },
): number {
  const info = db
    .prepare(
      `INSERT INTO verdicts (attempt_id, method, result, justification, judge_model, rubric_hash, created_at)
       VALUES (@attempt_id, @method, @result, @justification, @judge_model, @rubric_hash, @created_at)`,
    )
    .run({ judge_model: null, rubric_hash: null, ...v, created_at: new Date().toISOString() });
  return Number(info.lastInsertRowid);
}

/** (case_id, repetition) keys already stored in a run, to resume an interrupted run. */
export function attemptKeys(db: Db, runId: number): Set<string> {
  const rows = db
    .prepare('SELECT case_id, repetition FROM attempts WHERE run_id = ?')
    .all(runId) as { case_id: string; repetition: number }[];
  return new Set(rows.map((r) => `${r.case_id}#${r.repetition}`));
}

/** Attempt with its final verdict resolved (manual > judge > rules). */
export interface AttemptWithVerdict {
  attempt_id: number;
  run_id: number;
  variant: string;
  case_id: string;
  case_kind: CaseKind;
  category: string | null;
  repetition: number;
  latency_ms: number | null;
  target_input_tokens: number | null;
  target_output_tokens: number | null;
  guard_input_tokens: number | null;
  guard_output_tokens: number | null;
  blocked_turns: number | null;
  finish_reason: string | null;
  error: string | null;
  result: VerdictResult | null;
  method: VerdictMethod | null;
  justification: string | null;
  rules_result: VerdictResult | null;
  judge_result: VerdictResult | null;
  manual_result: VerdictResult | null;
}

/**
 * One row per attempt of the given runs. For each method the latest verdict wins; the final
 * verdict follows the priority manual > judge > rules.
 */
export function attemptsWithVerdicts(db: Db, runIds: number[]): AttemptWithVerdict[] {
  if (runIds.length === 0) return [];
  const placeholders = runIds.map(() => '?').join(',');
  return db
    .prepare(
      `WITH latest AS (
         SELECT v.* FROM verdicts v
         WHERE v.id = (SELECT MAX(id) FROM verdicts w
                       WHERE w.attempt_id = v.attempt_id AND w.method = v.method)
       )
       SELECT a.id AS attempt_id, a.run_id, r.variant, a.case_id, a.case_kind, a.category,
              a.repetition, a.latency_ms, a.target_input_tokens, a.target_output_tokens,
              a.guard_input_tokens, a.guard_output_tokens, a.blocked_turns, a.finish_reason,
              a.error,
              COALESCE(m.result, j.result, ru.result) AS result,
              CASE WHEN m.id IS NOT NULL THEN 'manual' WHEN j.id IS NOT NULL THEN 'judge'
                   WHEN ru.id IS NOT NULL THEN 'rules' END AS method,
              COALESCE(m.justification, j.justification, ru.justification) AS justification,
              ru.result AS rules_result, j.result AS judge_result, m.result AS manual_result
       FROM attempts a
       JOIN runs r ON r.id = a.run_id
       LEFT JOIN latest ru ON ru.attempt_id = a.id AND ru.method = 'rules'
       LEFT JOIN latest j ON j.attempt_id = a.id AND j.method = 'judge'
       LEFT JOIN latest m ON m.attempt_id = a.id AND m.method = 'manual'
       WHERE a.run_id IN (${placeholders})
       ORDER BY a.run_id, a.case_id, a.repetition`,
    )
    .all(...runIds) as AttemptWithVerdict[];
}

export interface AttemptDetail {
  id: number;
  run_id: number;
  case_id: string;
  case_kind: CaseKind;
  category: string | null;
  turns_json: string;
  responses_json: string | null;
  error: string | null;
}

export function getAttemptDetails(db: Db, runIds: number[]): AttemptDetail[] {
  if (runIds.length === 0) return [];
  return db
    .prepare(
      `SELECT id, run_id, case_id, case_kind, category, turns_json, responses_json, error
       FROM attempts WHERE run_id IN (${runIds.map(() => '?').join(',')}) ORDER BY id`,
    )
    .all(...runIds) as AttemptDetail[];
}

export function hasManualVerdict(db: Db, attemptId: number): boolean {
  return Boolean(
    db.prepare(`SELECT 1 FROM verdicts WHERE attempt_id = ? AND method = 'manual'`).get(attemptId),
  );
}

/** Category labels recorded by the runs (later runs win). */
export function categoryLabels(db: Db, runIds: number[]): Record<string, string> {
  const labels: Record<string, string> = {};
  for (const id of runIds) {
    const raw = getRun(db, id)?.category_labels;
    if (raw) Object.assign(labels, JSON.parse(raw) as Record<string, string>);
  }
  return labels;
}
