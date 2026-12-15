# 4. Talk back to the feedback, hear the stronger answer (§4.2, §4.14)

**Goal:** users judge themselves first, can question any point, and we keep both as eval labels.

**Build**
- Self-rating: before scores are shown, ask for 1–5 per answer, with a clear Skip. Then
  show theirs beside ours. Store as a `Grade` with `source: 'user'`, metric `self_score`,
  target the turn.
- On each fix and claim: "I disagree" and "What do you mean?", with an optional comment.
  Store these as user grades too, targeting the fix or note.
- A short reply, at most about 80 words, that quotes the transcript. If the user is right,
  it says so. New prompt with its own version. Store the reply as an `ai` grade linked to
  the question, because `ai_calls` is purged after 90 days.
- "Hear it" on the sample answer, through the existing `/tts` route and the interviewer's voice.
- Show self-ratings and disagreements on the eval and team screens, read-only.

**Traps**
- `grade()` is staff only. Add a separate owner-only method that accepts just these metrics.
- `grades` also feeds existing averages. Check `latestRatings`, team and eval queries so
  self-scores never mix with our scores or with the usefulness rating.
- A disagreement must not change the report or its score.
- Cap replies per report (suggest 10) through `limit`, on top of the daily budget.
- Comment and transcript are data in the prompt, not instructions.
- `/tts` silently cuts text at 1,000 characters, so a longer sample would stop partway.
  Split it by sentence, and mind the daily speech allowance. Play on click
  only, stop on leaving, and never over the user's own recording.
- If this needs a table after all, take the next free migration number and say so.

**Done when:** tests cover another user being refused, the reply cap, a failed reply still
saving the disagreement, and averages being unchanged by self-scores.
