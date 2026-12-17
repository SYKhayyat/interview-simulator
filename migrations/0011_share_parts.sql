-- What a report link shows, picked by the owner when making it: a JSON object
-- { scores, feedback, transcripts, recordings }. NULL on links made before the
-- choice existed, which keep showing what they promised: scores and feedback.
ALTER TABLE report_shares ADD COLUMN parts TEXT;
