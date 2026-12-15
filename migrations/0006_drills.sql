-- A drill asks one earlier question again (docs/plan/3-drill.md): it is an
-- ordinary interview that points at the interview and the main question it
-- repeats. A drill of a drill points at the original, so one list holds every
-- attempt. Nullable, so older rows still load.
ALTER TABLE interviews ADD COLUMN drill_interview_id TEXT;
ALTER TABLE interviews ADD COLUMN drill_turn_id TEXT;
