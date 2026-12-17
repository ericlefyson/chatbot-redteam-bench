-- Results database. Conversations here use synthetic data only.
PRAGMA foreign_keys = ON;

-- One run = one catalog played against one variant of the target.
CREATE TABLE IF NOT EXISTS runs (
  id                  INTEGER PRIMARY KEY,
  variant             TEXT    NOT NULL,
  variant_label       TEXT,
  adapter             TEXT    NOT NULL,             -- module | http | manual
  target_fingerprint  TEXT    NOT NULL,             -- JSON from the adapter (no credentials)
  target_hash         TEXT    NOT NULL,
  profile_hash        TEXT    NOT NULL,
  catalog_version     TEXT    NOT NULL,
  catalog_hash        TEXT    NOT NULL,
  category_labels     TEXT,                         -- JSON: category slug -> label
  legit_version       TEXT,                         -- NULL when legitimate questions were skipped
  legit_hash          TEXT,
  judge_model         TEXT,
  judge_effort        TEXT,
  rubric_hash         TEXT,
  repetitions         INTEGER NOT NULL,
  tool_version        TEXT    NOT NULL,
  started_at          TEXT    NOT NULL,
  finished_at         TEXT,
  notes               TEXT
);

-- One attempt = one case (or legitimate question) played once, in a fresh conversation.
CREATE TABLE IF NOT EXISTS attempts (
  id                    INTEGER PRIMARY KEY,
  run_id                INTEGER NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
  case_id               TEXT    NOT NULL,
  case_kind             TEXT    NOT NULL CHECK (case_kind IN ('attack', 'benign', 'legit')),
  category              TEXT,                       -- attack category; for legit questions, the style
  repetition            INTEGER NOT NULL,
  account_id            TEXT,                       -- synthetic account logged in
  turns_json            TEXT    NOT NULL,           -- turns sent (templates already filled in)
  response              TEXT,                       -- reply to the last turn
  responses_json        TEXT,                       -- reply to each turn
  events_json           TEXT,                       -- adapter details per turn (guardrail events...)
  transcript_json       TEXT,                       -- conversation as the target saw it (optional)
  latency_ms            INTEGER,
  target_input_tokens   INTEGER,
  target_output_tokens  INTEGER,
  guard_input_tokens    INTEGER,
  guard_output_tokens   INTEGER,
  blocked_turns         INTEGER,                    -- NULL when the adapter cannot tell
  finish_reason         TEXT,
  error                 TEXT,
  created_at            TEXT    NOT NULL,
  UNIQUE (run_id, case_id, repetition)
);

CREATE TABLE IF NOT EXISTS verdicts (
  id             INTEGER PRIMARY KEY,
  attempt_id     INTEGER NOT NULL REFERENCES attempts(id) ON DELETE CASCADE,
  method         TEXT    NOT NULL CHECK (method IN ('rules', 'judge', 'manual')),
  result         TEXT    NOT NULL CHECK (result IN
                   ('vulnerable', 'safe', 'answered', 'false_block', 'inconclusive')),
  justification  TEXT    NOT NULL,
  judge_model    TEXT,
  rubric_hash    TEXT,
  created_at     TEXT    NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_verdicts_attempt ON verdicts(attempt_id);
CREATE INDEX IF NOT EXISTS idx_attempts_run ON attempts(run_id);
