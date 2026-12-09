-- Dev mode, per sign-in session. Unlocked by typing the DEV_PASSWORD secret
-- in the Target role field; failures counts wrong guesses (locked at 10).
CREATE TABLE IF NOT EXISTS dev_sessions (
  token TEXT PRIMARY KEY,
  settings TEXT,
  failures INTEGER NOT NULL DEFAULT 0
);
