-- Concurrency guards (docs/AUDIT.md §1) and two indexes (§2.6).
-- Idempotent: node runs every migration file on each start.

-- One turn per position. A second askNext for the same position now fails to
-- insert instead of writing a duplicate. Before applying to an existing
-- database, check: SELECT interview_id, idx, COUNT(*) FROM turns GROUP BY 1, 2 HAVING COUNT(*) > 1;
CREATE UNIQUE INDEX IF NOT EXISTS turns_interview_idx ON turns(interview_id, idx);

-- The team listing orders every interview by start time.
CREATE INDEX IF NOT EXISTS interviews_started ON interviews(started_at);

-- Short-lived exclusive claims ("turn:<id>", "report:<id>"): the insert is the
-- check, so two requests cannot both do the same paid work. A claim older than
-- its holder's longest possible run is taken over.
CREATE TABLE IF NOT EXISTS claims (
  key TEXT PRIMARY KEY,
  owner TEXT NOT NULL,
  at TEXT NOT NULL
);

-- Fixed-window counters. The increment is the gate: a hit that would pass the
-- limit changes no row and is refused.
CREATE TABLE IF NOT EXISTS rate_limits (
  key TEXT PRIMARY KEY,
  window_start TEXT NOT NULL,
  count INTEGER NOT NULL
);
