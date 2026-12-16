-- The voice warm-up's one number, as the person's own baseline: the typical
-- phrase's pitch movement in semitones, and when it was measured. NULL until
-- they record one. The warm-up recording itself is never stored.
ALTER TABLE accounts ADD COLUMN warmup TEXT;
