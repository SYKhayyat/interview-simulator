-- Practice or interview mode, and how many main questions were planned.
-- `length` (short = 3, standard = 5) is no longer read; new rows store 'custom'.
ALTER TABLE interviews ADD COLUMN mode TEXT NOT NULL DEFAULT 'practice';
ALTER TABLE interviews ADD COLUMN questions INTEGER NOT NULL DEFAULT 3;
UPDATE interviews SET questions = 5 WHERE length = 'standard';
