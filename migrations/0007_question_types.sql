-- Question types: what each turn asks (opener, motivation, behavioral,
-- situational, closing) and the theme of a behavioral or situational one.
-- Null question_type reads as behavioral, so turns saved before this keep working.
ALTER TABLE turns ADD COLUMN question_type TEXT;
ALTER TABLE turns ADD COLUMN theme TEXT;
-- What the interviewer answered when the candidate asked the questions (closing turn only).
ALTER TABLE turns ADD COLUMN reply TEXT;
-- JSON list of the kinds of questions chosen at setup; null is the default for the mode.
ALTER TABLE interviews ADD COLUMN mix TEXT;
