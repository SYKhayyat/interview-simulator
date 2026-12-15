-- Question types: what each turn asks (opener, motivation, behavioral,
-- situational, closing) and the theme of a behavioral or situational one.
-- Null question_type reads as behavioral, so turns saved before this keep working.
ALTER TABLE turns ADD COLUMN question_type TEXT;
ALTER TABLE turns ADD COLUMN theme TEXT;
-- 'full' when practice mode was asked for the full mix of types; null is the
-- default for the mode (behavioral for practice, the full mix for interviews).
ALTER TABLE interviews ADD COLUMN mix TEXT;
