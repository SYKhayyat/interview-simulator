-- Read-only report links (docs/plan/6-instructor.md, §4.12). Only adds, and safe to run again.
--
-- Only the SHA-256 hash of a link's token is stored, never the token, so a leaked database
-- hands out no working links. revoked_at set = the owner turned the link off.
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
