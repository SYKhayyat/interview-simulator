-- The eval screen: one row per analysis of an interview (docs: Eval screen).
-- Idempotent: node runs every migration file on each start.
--
-- `body` holds the run as JSON. Notes, review and judge are columns of their
-- own so that saving one never overwrites another written at the same time.
CREATE TABLE IF NOT EXISTS eval_runs (
  id TEXT PRIMARY KEY,
  interview_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  commit_sha TEXT,
  created_at TEXT NOT NULL,
  body TEXT NOT NULL,
  notes TEXT NOT NULL DEFAULT '',
  review TEXT,
  judge TEXT
);

CREATE INDEX IF NOT EXISTS eval_runs_interview ON eval_runs(interview_id, created_at);
