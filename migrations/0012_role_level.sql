-- How senior the target role is: 'intern', 'entry', 'mid', 'senior' or 'lead',
-- chosen at setup. It sets how deep a question goes and what the report expects
-- of an answer. NULL on rows written before it existed, and when the candidate
-- did not say: those are judged as early-career roles.
ALTER TABLE interviews ADD COLUMN role_level TEXT;
