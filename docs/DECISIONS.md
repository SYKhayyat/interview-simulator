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
| 6 | The interview cannot start without a working microphone (S4, Failure cases, check 12) | Start opens the microphone first and creates nothing if it cannot. The five-second sound test is offered, not required | A returning user shouldn't have to retest on every visit. A blocked, missing or busy mic fails check 12's way; a muted one is only caught by the test or by the first answer |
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
  silences are fine. It starts when the voice can be heard, not when it is asked for.
- **"Hmm, okay" is only for long waits** (changed 2026-12-16). It used to play after
  most answers, to cover the wait. The next question is now usually ready within 2 s
  and its voice starts at once, so a clip would delay it by about a second. It plays
  only when the wait passes 2.5 s, and the question then follows it directly.
- **The streamed voice is uncompressed** (2026-12-16). Browsers hold back a fixed
  number of bytes before playing, and at MP3's 6 KB per second of speech that was most
  of a question. Measured locally with a stream arriving at three times real time,
  first sound: Firefox 3.0 s as MP3 and 0.2 s as 48 kHz WAV; Chrome 2.2 s and 0.8 s.
  The cost is about 100 KB per second of speech.
- **One word per score** (2026-12-16): 4+ Strong, 3.5+ Almost there, 2.5+ Fair, below
  that Needs work. The report used to add a second word ("Promising") next to it, and
  2.7 out of 5 was called both promising and almost there.
- **Lost audio is caught, not blamed.** The browser marks stretches where the
  microphone sent no sound (most samples exactly zero for 0.4 s or more) and
  sends them with the answer. The candidate is told right away; measures skip
  slow starts and pauses there; the analyzer is told the transcript has gaps.
- **Length is judged in words, per question.** The analyzer sets the expected
  length for each question in words (clamped to sane bounds), because people
  speak at different speeds. Under 15 s counts as short
  only when no such length was set. Pace is flagged only at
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
  Practice, Interview or One-way interview, instead of a mode and a format,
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
  Since 2026-12-17 a link to the posting can be pasted instead of its text. The
  server opens the page (public http(s) addresses only, checked at every redirect,
  2 MB at most, 10 s), takes the posting from its JobPosting markup or else the
  page text, and reads that as if it were pasted. A link counts against the same
  20 a day. Sites that need a sign-in (LinkedIn, often) get "paste the text instead".
- **No story bank.** It was built in the tailoring branch and taken out: a place to
  write stories is a different product from practising an interview.
- **A report can be shared by link or printed** (decided 2026-12-15). A link works for
  7 days unless the owner picks 1 or 30, and can be turned off at any time. The
  reader needs no account. Since 2026-12-17 the owner chooses what a link carries:
  scores and verdict, feedback and coaching, full transcripts, recordings (all
  ticked by default; a recording brings its transcript). The reader gets the real
  report screen, read-only, with the first name, the role and the questions, and
  never the email address or any id. Links made before then (no choice stored)
  show scores and feedback only.
- **No classes and no review list.** Cohorts with join codes and assignments, and a
  staff list of reports to check, were built in the instructor branch and taken
  out: running a course is a different product from practising an interview.
- **A check-in shows the report so far, mid-interview** (decided 2026-12-15). In
  Practice, once an answer is in, "How am I doing so far?" pauses the answer and
  opens the report over it: the same analyzer, over the answers given up to now,
  with its own score, verdict and fixes. It says plainly that the score
  is only up to here. Nothing is stored, so the final report is still written
  afresh over every answer — and the two are counted apart, a check-in being one
  analyzer run against a daily limit of its own (`checkpointsPerDay`, 10).
  Opening it really stops the interview: the microphone records nothing behind
  the panel, even when it is opened while the interviewer is still speaking.
  Interview mode keeps no pause of any kind, and the one-way format is one take,
  so neither offers it. The analyzer is told it is part-way through, so it never
  blames the candidate for questions it has not asked yet.
- **History has two more trends:** typical answer length and voice variety, beside
  the score, fillers, pace and time to start. These run across interviews, where
  each point is a whole interview.
- **A goal picked at a check-in gets one line in the report** (decided 2026-12-16).
  The goal is optional. The line gives the number before and after and nothing
  else: no "met", better or worse, because a few answers on each side cannot
  carry a verdict. If a side could not be measured, it says so. With several
  check-ins, the split is the first one where a goal was picked. Silences are
  counted per answer, since the two sides rarely hold the same number. The goal
  and the split come from the interview's own timeline events, so nothing new is
  stored or migrated, and regenerating a report reads the same split.
- **The decision model reads an answer, it never writes one** (decided
  2026-12-15). Between two answers, while the next question is being written and
  an acknowledgement plays, one reading of the answer just given is asked for. A
  decision model (Gemini Decision 2 through OpenRouter, `DECIDER=openrouter`)
  returns only codes — a probability, a choice — and every sentence shown is
  written in `packages/core/src/decide.ts`, so nothing can be invented and the
  closed set of lines can be read and tested. Rules answer first and alone when
  there is no key, and they only say what they can count: length, the same
  opening over and over, "we" far more than "I". Whether a result or an example
  is missing takes reading, so only the model may say it. A failure or a slow
  answer costs the tip, never the turn. It is shown closed, as "Tip on your last
  answer", so it is read only by someone who wants it just then. Practice only:
  a real interview has no coach at the table. This is why it sits at the seam
  and not live: at fifteen seconds there is no ending to judge, so a live check
  would mostly report that the answer is unfinished.
- **Filler words are counted only where the transcriber keeps them.** Deepgram is
  asked for them on every request. Whisper-style services drop them and have no
  setting for it, so with one of those the filler numbers are hidden rather than
  shown too low, and so is a filler goal.
- **A decision record, not a decider** (considered 2026-12-15). An LLM layer that
  picks the next question or re-ranks the fixes was considered and not added: the
  question plan is deterministic and frozen by tests, and a paid call per turn
  would make an interview harder to reproduce. What the app decides is already
  recorded where it is judged (the trace and the grades); saying why in words
  belongs there if it is added at all.
- **On a phone, leaving the page pauses a Practice answer** (2026-12-16). A
  locked phone or another app in front can record silence. It stays paused on
  return until the person presses Resume, so nothing is recorded unannounced.
  Interview mode and the one-way format have no pause, so they carry on, as does
  a computer, where switching windows is normal. The screen is kept on during
  an interview, and a microphone that stops by itself is said on screen, in
  every mode, with what was recorded kept.
- **Built and then dropped** (2026-12-16):
  - *Half-time table* (the answers before and after a check-in, measure by
    measure): too few answers on each side, so it is mostly noise.
  - *Live cues* (a filler and word count while answering): they make people
    self-conscious, and the count is incomplete.
  - *Voice warm-up* (a read-aloud kept as a baseline): a page and a database
    column for one weak number.
  - *Answer-by-answer charts*: 3 to 5 points look like a trend but aren't one.
- **From the ideas list** (2026-12-16, `interview-simulator-ideas.md`): all
  eighteen ideas built on branch `ideas-2026-12-16`.
  - *Ending early keeps the answer in progress*: sent with `ending: true`, which
    stores it, writes no next question, and finishes the interview as ended
    early. A failed upload keeps the recording in memory for one resend.
  - *Space finishes an answer* in every mode, with the same guards as the Done
    button, and never inside the first second.
  - *The marked transcript and player sit in the open* on each answer, with the
    timeline strip beside them; closing a card pauses its recording.
  - *"Did you fix that?"* judges this interview against the previous report's
    top fix, from the owner's interviews including drills. A reply whose quote
    is not word for word is dropped, never repaired; evals and replays pass
    nothing. The analyzer prompt is `analyzer-v14`.
  - *The sample report* (`/sample-report`) is one of the owner's own real
    interviews, shown whole on the real report screen with its recordings (decided
    2026-12-17; it replaced Riley, a made-up candidate whose page did not look like
    the app). Which one is the `SAMPLE_INTERVIEW_ID` variable in `wrangler.toml`;
    hiding or deleting that interview takes the sample down.
  - *Not built, on purpose*: the Deepgram comparison (paid API calls for
    research) and camera self-view (owner chose to skip both "Later" items).
  - *The analyzer prompt changed* (v14): evals were not rerun — that spends the
    AI allowance and waits for a yes.
- **A follow-up is decided, never owed** (decided 2026-12-17). A main question no
  longer owes one follow-up and then one more: after every answer, the first one
  included, the interviewer is asked whether there is something worth clearing up,
  and `planNext` stops it at three (`MAX_FOLLOW_UPS`). The prompt says to ask only
  for a gap (their own action, the result and a number, what they learned, what
  happened next) or a detail that does not add up (numbers or dates that
  contradict, a timeline that cannot be true, a word that looks misheard), and to
  say what it noticed before the question when that is how a person would put it.
  A complete answer goes straight on, but the first decision on a question leans
  towards asking one (`FIRST_FOLLOW_UP`), since most answers leave something.
  Ending on the last main answer before it has had any follow-up counts as
  ended early, not completed. The interviewer prompt is `interviewer-v6`.
- **One follow-up is owed again** (decided 2026-12-29, replaces the entry above
  where they differ). The spec (I3) asks for follow-ups on every answer to a
  main question, so each main question now gets at least one; the interviewer
  still decides on a second and third (`MAX_FOLLOW_UPS`, one more than the
  spec's 2, on purpose). The one-way format still has none. Ending on the last
  main answer before its follow-up counts as ended early. The interviewer prompt
  is `interviewer-v7`. A rambling answer that never reached a result is quoted
  where it stops (`analyzer-v17`). Evals were not rerun.
- **Role level** (decided 2026-12-17). Setup asks how senior the role is (intern,
  entry, mid, senior, lead, or not sure), stored as `interviews.role_level`
  (migration `0012`), and it decides both the questions and the grading:
  - *The questions.* The level weighs the questions, it does not gate them:
    every level rotates through all six themes, `leadership` included. The
    interviewer is told how deep each level goes, and that an intern or entry
    candidate is asked about leadership at their own scale (a class project, a
    club, a shift).
  - *No level picked.* The role title decides ("Senior backend engineer" is
    senior), for both the questions and the grading; only with no role, or a
    title that does not say, is it judged as early career.
  - *The grading.* The report packet carries the level (since `packet-v5`) and
    the analyzer's quality scale spells out what "specific and convincing"
    means at each level: an honest small intern story can be a 5, while a mid
    answer that only lists the tasks they were given tops out at 3 and a senior
    one needs judgement, scope beyond their own tasks and an outcome. The scale
    itself, STAR and the expected length in words do not move with the level:
    the level changes the scope and judgement expected, never the volume.
  It is a separate question from the role text, because the text can say
  anything. The interviewer prompt is `interviewer-v6`, the analyzer
  `analyzer-v16`, the judge `judge-v3`. An unknown level is dropped, not stored;
  a drill copies its source's level.
- **The report opens short** (decided 2026-12-18). A tester found it "a little
  overwhelming". It now shows the score and verdict, what to work on, and the
  answers, every one closed. The numbers, how you sounded, the goal line, the
  job's skills and the stronger example answer sit in one closed "More detail"
  section below the answers, which names what is inside. Nothing was taken out. A
  link to something in a closed section opens it, and printing opens them all.
  Shared links and the sample report use the same layout; the mid-interview
  check-in keeps its numbers in the open.
