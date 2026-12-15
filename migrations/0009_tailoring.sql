-- Tailoring (docs/plan/7-tailoring.md): a pasted job posting becomes competencies,
-- and the candidate keeps a story bank of their own examples.
--
-- The posting itself is never stored: only the words read out of it, with the
-- interview they shaped. Old interviews keep working: the column is nullable and
-- reads as "no posting was given".
ALTER TABLE interviews ADD COLUMN competencies TEXT;

-- One story per row, owned by the account and reusable across interviews.
-- `source_interview_id`/`source_turn_id` say which answer it was saved from;
-- deleting that interview clears them and keeps the story.
CREATE TABLE IF NOT EXISTS stories (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL REFERENCES accounts(id),
  title TEXT NOT NULL,
  text TEXT NOT NULL,
  themes TEXT NOT NULL,
  source_interview_id TEXT,
  source_turn_id TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS stories_owner ON stories(owner_id, updated_at);
CREATE INDEX IF NOT EXISTS stories_source ON stories(source_interview_id);
