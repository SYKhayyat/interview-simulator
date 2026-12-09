-- Schema for D1 (Cloudflare) and node:sqlite (local). Same SQL in both.
CREATE TABLE IF NOT EXISTS accounts (
  id TEXT PRIMARY KEY,
  subject TEXT NOT NULL UNIQUE,
  email TEXT NOT NULL,
  name TEXT NOT NULL,
  role TEXT NOT NULL,
  created_at TEXT NOT NULL,
  notice_accepted_at TEXT
);

CREATE TABLE IF NOT EXISTS sessions (
  token TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES accounts(id),
  expires_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS interviews (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL REFERENCES accounts(id),
  target_role TEXT,
  length TEXT NOT NULL,
  status TEXT NOT NULL,
  started_at TEXT NOT NULL,
  ended_at TEXT,
  last_activity_at TEXT NOT NULL,
  deleted_by_user INTEGER NOT NULL DEFAULT 0,
  failure_reason TEXT,
  strategies TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS interviews_owner ON interviews(owner_id, started_at);

CREATE TABLE IF NOT EXISTS turns (
  id TEXT PRIMARY KEY,
  interview_id TEXT NOT NULL REFERENCES interviews(id),
  idx INTEGER NOT NULL,
  kind TEXT NOT NULL,
  main_index INTEGER NOT NULL,
  prompt TEXT NOT NULL,
  asked_at TEXT NOT NULL,
  answer TEXT
);
CREATE INDEX IF NOT EXISTS turns_interview ON turns(interview_id, idx);

CREATE TABLE IF NOT EXISTS reports (
  id TEXT PRIMARY KEY,
  interview_id TEXT NOT NULL REFERENCES interviews(id),
  created_at TEXT NOT NULL,
  status TEXT NOT NULL,
  body TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS reports_interview ON reports(interview_id, created_at);

CREATE TABLE IF NOT EXISTS grades (
  id TEXT PRIMARY KEY,
  interview_id TEXT NOT NULL REFERENCES interviews(id),
  report_id TEXT,
  source TEXT NOT NULL,
  author TEXT NOT NULL,
  metric TEXT NOT NULL,
  target TEXT NOT NULL,
  score REAL,
  label TEXT,
  comment TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS grades_interview ON grades(interview_id);
CREATE INDEX IF NOT EXISTS grades_metric ON grades(metric, source);

CREATE TABLE IF NOT EXISTS ai_calls (
  id TEXT PRIMARY KEY,
  interview_id TEXT,
  step TEXT NOT NULL,
  provider TEXT NOT NULL,
  model TEXT NOT NULL,
  prompt_version TEXT,
  input TEXT NOT NULL,
  output TEXT NOT NULL,
  ms INTEGER NOT NULL,
  cost_usd REAL,
  error TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS ai_calls_interview ON ai_calls(interview_id, created_at);

CREATE TABLE IF NOT EXISTS events (
  id TEXT PRIMARY KEY,
  interview_id TEXT NOT NULL REFERENCES interviews(id),
  at TEXT NOT NULL,
  type TEXT NOT NULL,
  turn_id TEXT,
  data TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS events_interview ON events(interview_id, at);
