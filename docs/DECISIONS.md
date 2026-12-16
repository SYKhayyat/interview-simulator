# Product decisions, and where we differ from the v1 spec

Each row is a choice we made on purpose. IDs are the spec's own. "Check n" is an
acceptance check. [SPEC-ISSUES.md](SPEC-ISSUES.md) is the companion list of
problems in the spec itself.

## Differences from the spec

| # | Spec says | We do | Why |
|---|---|---|---|
| 1 | At most 3 interviews a day (A3, check 9) | At most 10 main questions a day (`DAILY_QUESTIONS`). Follow-ups are free, ending early costs only the questions asked, and an unfinished interview holds its questions | Interviews differ in length, so counting interviews charges a 1-question practice the same as a 10-question one. **Check 9 as written fails**: a fourth interview can start if questions are left |
| 2 | Short (3) or Standard (5) (S3) | Short (3), Standard (5), and Custom (1 to 10) | Keeps the spec's two presets and lets people practise one question or a long run |
| 3 | An answer runs 3:00, with a warning at 2:30 (I6) | It runs 10:00, with a warning at 9:30 | See "The answer limit" below |
| 4 | Answer length flagged under 30 s or over 2 min (Measures) | The analyzer says how long each question calls for, and short or long is flagged against that | A good answer to a broad question is longer than one to a narrow follow-up. One fixed window flags good answers |
| 5 | The screen shows the question as text and a live transcript (I1, I5) | Practice mode does. Interview mode shows neither, and has no pause, skip, timer or question count; each question can be heard once more | Interview mode is meant to be like a real interview, where nothing is written down in front of you and the text is a distraction |
| 6 | The interview cannot start without a working microphone (S4, Failure cases, check 12) | The mic test is offered, not required. The browser asks for permission when the first answer records | A returning user shouldn't have to retest on every visit. **Check 12 as written fails**: with the mic blocked, Start still creates the interview and the problem shows at the first answer |
| 7 | Delete removes it from your History; nothing is erased (H3, A4) | Two buttons: **Hide from my history** (the spec's delete) and **Delete permanently** | A button that erases nothing shouldn't be the only "delete", and people should be able to remove recordings of their own voice. Check 13 passes with the hide button. The team loses anything a user deletes permanently |
| 8 | Everything in the table is saved (D1) | It is, except that AI call logs and timeline events are purged after 90 days | These logs hold copies of transcripts and grow fastest; interviews, audio and reports stay |
| 9 | Not required: feedback on vocal tone and delivery | We report pitch and speed against the words | An addition. It doesn't replace anything the spec asks for |
| 10 | Not covered (RESEARCH.md §4.4 and the privacy brief suggest it) | We do not opt out of AI providers training on the data (`mip_opt_out`, `data_collection: deny`) | The owner puts cost and reliability first: Deepgram's docs warn the opt-out affects pricing, and OpenRouter's narrows which providers can serve a model. The notice and privacy page say so plainly |

Self-serve **Delete all my data** (account, interviews and audio) is also an addition.

### The answer limit

The spec contradicts itself here. I2 and the Screens section say a turn ends
*only* when the user clicks Done answering; I6 says it also ends at 3:00. We
keep a hard stop, so I6's idea, but put it where it only catches what has gone
wrong:

- 3 minutes cuts off good long answers. Length is coaching, so the report
  says when an answer ran long (row 4) and the interview doesn't interrupt it.
- A stop is still needed: it ends a forgotten recording and bounds what one
  answer costs to transcribe and how big the upload is (the server takes 20 MB).

At 10:00 the browser submits what was recorded and marks the answer `timedOut`.
The limit is enforced in the browser; the server enforces the upload size.

## Choices that follow the spec but are worth stating

- **Voice only (I2).** The web app has no typed answer. The plugin surfaces (CLI,
  MCP, REST API) accept text, since they have no microphone.
- **Permanent delete and the daily limits.** Questions asked and AI money spent
  today still count after a permanent delete, so deleting cannot buy more.
  "Delete all my data" removes the account and its counts with it.
- **A hidden interview** can't be permanently deleted once the Undo message is
  gone, because it no longer appears for its owner. "Delete all my data" still
  removes it.
- **The microphone is recorded raw.** Echo cancellation, noise suppression and
  automatic gain are off. On an ordinary laptop, Chrome's call processing cut
  whole stretches of a candidate's answers to exact silence (12 seconds of one
  answer), and the report then blamed them for a slow start and a cut-off
  sentence. Nothing plays while we record, so there is no echo to cancel.
  Levels are evened out after recording, for playback and pitch.
- **The sound wave is the interviewer's voice and nothing else.** It is drawn while
  a question is being spoken or read again, and never while the answer records.
  The page does not meter the microphone, so a wave during listening would be an
  animation about nothing — and it would contradict the line telling people that
  silences are fine. The wait for the next question is filled by the recorded
  "Hmm"/"Mm-hmm" clips instead, which are the interviewer's voice too.
- **Lost audio is caught, not blamed.** The browser marks stretches where the
  microphone sent no sound (most samples exactly zero for 0.4 s or more) and
  sends them with the answer. The candidate is told right away; measures skip
  slow starts and pauses there; the analyzer is told the transcript has gaps.
- **Length is judged in words, per question.** The analyzer sets the expected
  length for each question in words (clamped to sane bounds), because people
  speak at different speeds. Under 15 s is always short. Pace is flagged only at
  the extremes (over 230 or under 90 words a minute), and the separate "Rushed"
  delivery signal is gone, so one fast answer is not flagged twice.
- **The interviewer does not cut in on a long answer** (decided 2026-12-15; it was
  built in the formats branch and taken out). It added a lot of moving parts for
  something the report already tells you afterwards.
- **The one-way format is audio only.** The recorded-video style interview
  (§4.9) is presented as the shape of the interview, not as a video call:
  nothing is filmed and nobody watches live. The app says so on the setup screen
  rather than leaving it to be discovered.
- **Setup asks one question about the kind of interview** (decided 2026-12-15):
  Practice, Interview or One-way video style, instead of a mode and a format,
  because one-way has only one way to run. After that comes the length. The kinds
  of questions and the practice help are closed rows that say what is set now, so
  nobody has to open them, and Start works without touching anything.
- **No emoji icons in the app.** The owner finds they look machine-made. Plain
  text marks (✓, ▸, →) stay.
- **The app picks the kinds of questions, unless the candidate wants to.** With 3
  or more questions, setup has a list to open, in Practice only (2026-12-15): in a real
  interview nobody chooses what they are asked. The same list has the skills from a
  pasted job posting, all ticked to begin with. Behavioral questions always stay, and every kind
  ticked is asked. There are never more kinds than questions; the closing turn
  counts as a kind, though not as a question. Under 3 questions
  everything is behavioral. Setup shows no sample questions and no order, so the
  interview stays unpredictable.
- **The interviewer answers the closing questions.** The answer is spoken, then
  kept in the report. The interviewer is told not to invent facts about a real
  company. If the AI is slow or fails, a stock line is used, so the interview
  always ends normally. The reply itself is not scored.
- **A job posting steers some questions, and the report says what came of it**
  (decided 2026-12-15). Each skill is aimed at by at most one main question, and
  about one in three of the story and situational questions stays ordinary. The
  candidate is never told which question was for which skill. The report says "you
  showed this", "we asked, but it didn't come through" or "it never came up", and
  a skill that never came up is not counted against anyone.
- **No story bank.** It was built in the tailoring branch and taken out: a place to
  write stories is a different product from practising an interview.
- **A report can be shared by link or printed** (decided 2026-12-15). A link works for
  7 days unless the owner picks 1 or 30, and can be turned off at any time. The
  reader needs no account. The page has the report, a first name and the role,
  and never the recording, the full transcript or the email address.
- **No classes and no review list.** Cohorts with join codes and assignments, and a
  staff list of reports to check, were built in the instructor branch and taken
  out: running a course is a different product from practising an interview.
- **A check-in shows the report so far, mid-interview** (decided 2026-12-15). In
  Practice, once an answer is in, "How am I doing so far?" pauses the answer and
  opens the report over it: the same analyzer, over the answers given up to now,
  with its own score, verdict, fixes and charts. It says plainly that the score
  is only up to here. Nothing is stored, so the final report is still written
  afresh over every answer — and the two are counted apart, a check-in being one
  analyzer run against a daily limit of its own (`checkpointsPerDay`, 10).
  Opening it really stops the interview: the microphone records nothing behind
  the panel, even when it is opened while the interviewer is still speaking.
  Interview mode keeps no pause of any kind, and the one-way format is one take,
  so neither offers it. The analyzer is told it is part-way through, so it never
  blames the candidate for questions it has not asked yet.
- **Charts say which way a number went.** The report already showed what the
  measures were (aggregate tiles); "Answer by answer" shows them as a line across
  the answers of one interview (fillers, pace, voice variety, length, time to
  start), and History's trends gained voice variety and typical answer length
  beside the score, fillers, pace and time to start. Drawn as hand-written SVG
  like the rest, with the arithmetic in `apps/web/src/lib/chart.ts` so it can be
  checked without a browser.
- **The check-in is the divider for a before-and-after** (decided 2026-12-15).
  The final report compares the answers either side of the first check-in
  where a goal was picked or a note written (or the first one, if none), from
  the same measures, and it does so whether or not the candidate wrote anything
  at the check-in: the stop itself is the divider, and asking for a note as well
  would make the comparison depend on remembering to type. A note, when written,
  is shown beside the numbers, and so is a goal picked there, with whether it was
  met. Fillers and silences are compared as rates, since the two sides rarely
  hold the same number of answers. The split, the note and the goal come from the
  interview's own timeline events, so nothing new is stored or migrated, and
  regenerating a report reads the same split.
- **The voice warm-up is a baseline, not a target** (decided 2026-12-15). A
  fifteen-second read-aloud is measured for pitch movement and that one figure is
  kept on the account; the recording is decoded in the page and never uploaded.
  Reports then compare voice variety with the person's own warm-up. Only the
  figure is stored (migration `0011`), because a baseline to measure against is
  the whole use of it, and a recording would need retention rules of its own.
- **The decision model reads an answer, it never writes one** (decided 2026-12-15).
  Between two answers, while the next question is being written and an
  acknowledgement plays, one reading of the answer just given is asked for. A
  decision model (Gemini Decision 2 through OpenRouter, `DECIDER=openrouter`)
  returns only codes — a probability, a choice — and every sentence shown is
  written in `packages/core/src/decide.ts`, so nothing can be invented and the
  closed set of lines can be read and tested. Rules answer first and alone when
  there is no key, and they only say what they can count: length, the same opening
  over and over, "we" far more than "I". Whether a result or an example is missing
  takes reading, so only the model may say it. A failure or a slow answer costs the hint, never the turn. Practice only: a real
  interview has no coach at the table. This is why it sits at the seam and not
  live: at fifteen seconds there is no ending to judge, so a live check would
  mostly report that the answer is unfinished.
- **Filler words are counted only where the transcriber keeps them.** Deepgram is
  asked for them on every request. Whisper-style services drop them and have no
  setting for it, so with one of those the filler numbers are hidden rather than
  shown too low. The browser's live preview drops some too, so the live count
  says "at least".
- **A decision record, not a decider** (considered 2026-12-15). An LLM layer that
  picks the next question or re-ranks the fixes was considered and not added: the
  question plan is deterministic and frozen by tests, and a paid call per turn
  would make an interview harder to reproduce. What the app decides is already
  recorded where it is judged (the trace and the grades); saying why in words
  belongs there if it is added at all.
