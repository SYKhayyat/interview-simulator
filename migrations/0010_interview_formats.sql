-- Which kind of interview this is: 'standard' (the app's mix of questions and
-- follow-ups) or 'one_way' (the recorded-video style format). NULL on rows
-- written before formats existed, which reads as 'standard'.
ALTER TABLE interviews ADD COLUMN format TEXT;
