-- Tailoring (docs/plan/7-tailoring.md): a pasted job posting becomes a few skills
-- the interview asks about and the report answers.
--
-- The posting itself is never stored: only the skills read out of it, with the
-- interview they shaped. Old interviews keep working: the column is nullable and
-- reads as "no posting was given".
ALTER TABLE interviews ADD COLUMN competencies TEXT;
