-- Instructor assignments, review queue and shareable reports (docs/plan/6-instructor.md, §4.11, §4.12).
-- Idempotent: node runs every migration file on each start; CREATE TABLE IF NOT EXISTS and the
-- ALTER below are skipped once the column exists. New columns are nullable or defaulted, so old
-- rows still load. Only adds.
--
-- A cohort is a group an instructor teaches. Students join with a random join code. An assignment
-- sets the practice (role, mode, questions) and an optional due date for the whole cohort. A
-- student's interview started from an assignment carries assignment_id so the instructor can see
-- who has done it.

CREATE TABLE IF NOT EXISTS cohorts (
  id TEXT PRIMARY KEY,
  instructor_id TEXT NOT NULL REFERENCES accounts(id),
  name TEXT NOT NULL,
  join_code TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS cohorts_instructor ON cohorts(instructor_id);

CREATE TABLE IF NOT EXISTS cohort_members (
  cohort_id TEXT NOT NULL REFERENCES cohorts(id),
  account_id TEXT NOT NULL REFERENCES accounts(id),
  joined_at TEXT NOT NULL,
  PRIMARY KEY (cohort_id, account_id)
);
CREATE INDEX IF NOT EXISTS cohort_members_account ON cohort_members(account_id);

CREATE TABLE IF NOT EXISTS assignments (
  id TEXT PRIMARY KEY,
  cohort_id TEXT NOT NULL REFERENCES cohorts(id),
  instructor_id TEXT NOT NULL REFERENCES accounts(id),
  target_role TEXT,
  mode TEXT NOT NULL DEFAULT 'practice',
  questions INTEGER NOT NULL DEFAULT 3,
  due_at TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS assignments_cohort ON assignments(cohort_id, created_at);

-- A read-only report link. Only the SHA-256 hash of the token is stored, never the token itself,
-- so a database leak does not hand out working links. revoked_at set = the owner pulled it.
CREATE TABLE IF NOT EXISTS report_shares (
  id TEXT PRIMARY KEY,
  interview_id TEXT NOT NULL REFERENCES interviews(id),
  owner_id TEXT NOT NULL REFERENCES accounts(id),
  token_hash TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  revoked_at TEXT
);
CREATE INDEX IF NOT EXISTS report_shares_interview ON report_shares(interview_id);
CREATE INDEX IF NOT EXISTS report_shares_owner ON report_shares(owner_id);

-- The review queue's "reviewed" mark: one row per (interview, reviewer). Kept out of the grades
-- table, which the talk-back family owns.
CREATE TABLE IF NOT EXISTS report_reviews (
  interview_id TEXT NOT NULL REFERENCES interviews(id),
  reviewer_id TEXT NOT NULL REFERENCES accounts(id),
  created_at TEXT NOT NULL,
  PRIMARY KEY (interview_id, reviewer_id)
);
CREATE INDEX IF NOT EXISTS report_reviews_reviewer ON report_reviews(reviewer_id);

-- Nullable and appended at the end of the interviews columns (drill also appends; whoever merges
-- later recounts the marks(...) in both INSERTs). No REFERENCES clause on purpose: foreign_keys
-- are ON, and an assignment can be removed with its instructor (purgeOwner) while students'
-- interviews that point at it must survive; the app checks the assignment exists when starting.
ALTER TABLE interviews ADD COLUMN assignment_id TEXT;