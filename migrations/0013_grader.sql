-- The fixed /grader test account: ordinary user rights, exempt from daily
-- limits, and the only account allowed to send typed answers.
ALTER TABLE accounts ADD COLUMN grader INTEGER NOT NULL DEFAULT 0;
