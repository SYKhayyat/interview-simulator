# Problems in the v1 spec

The assignment asks us to list the parts of the spec that don't make sense:
places where it contradicts itself, leaves something undefined, or reads like
text an AI generated without anyone checking it. Each item quotes the spec,
explains the problem, and says what this app does about it. Where the app
chooses to differ from the spec is listed in [DECISIONS.md](DECISIONS.md).

Item IDs (A3, I6, ...) are the spec's own.

---

## 1. Contradictions

### 1.1 "A turn ends only on Done answering" vs. a 3-minute hard stop
- **I2:** "A turn ends only when the user clicks Done answering. A pause never ends it."
- **Screens:** "the turn ends only on Done answering."
- **I6:** "An answer may run 3 minutes. The user is warned at 2:30, and the turn ends at 3:00."

Both can't be true. The word "only" is wrong because I6 adds a second way to end a turn.

**What we do:** there is a hard stop, so I6 wins in principle, but at 10:00 rather than 3:00 ([why](DECISIONS.md#the-answer-limit)). The answer is submitted automatically and marked `timedOut`. A pause still never ends a turn.

### 1.2 The answer is flagged as too long before the user is warned
- **Measures:** answer length is flagged when it runs "over 2 minutes".
- **I6:** the warning comes at 2:30.

An answer gets flagged as too long 30 seconds before the user hears anything about it. The warning should come before the flag threshold, or the threshold should be 3:00.

**What we do:** neither number is used. The analyzer judges the length each question calls for, and the only warning is 30 seconds before the 10:00 stop.

### 1.3 Delivery feedback is the problem being solved, and also out of scope
- **Problem:** today's AI voice modes "say nothing about your delivery."
- **Not required in v1:** "Feedback on vocal tone and delivery."

Three of the four measures (fillers, answer length, time to start) are delivery feedback, so this line contradicts the report section.

**What we do:** fillers and timing are reported as the spec's measures ask. We also added pitch and speed feedback, which the out-of-scope line says v1 does not require.

### 1.4 Two failure rules overlap for the report
- **AI service error:** "retry once. If it fails again, save the interview as failed."
- **Report cannot be produced:** "The interview stays saved, and the Report screen offers a Retry button."

Producing the report is an AI call, so a report failure falls under both rules. Under the first, the interview becomes *failed*. Under the second, it is saved and retryable.

**What we do:** the first rule covers the live interview steps (question, follow-up, transcription). The report rule covers the report: the interview keeps its status, and the user can retry as often as they like.

### 1.5 Supported browsers vs. how the work is graded
- **Failure cases:** "Supported: current Chrome, Edge and Safari on a laptop or desktop."
- **Peer ranking:** the app is graded on working on a phone as well as a laptop.

Leaving out Firefox and phones looks like a leftover from a design that used the browser's built-in speech recognition, which Firefox lacks. Nothing in the spec requires that design.

**What we do:** transcription runs on the server, so recording works in any browser with `MediaRecorder`, phones included. The browser's speech recognition only powers the optional live transcript, which says when it isn't available.

### 1.6 "Delete" does not delete
- **A4/H3:** deleting "removes it from your History, but the team keeps its copy … nothing is erased."
- **P4:** recordings "are not … used for anything else."

A button named Delete that erases nothing is a dark pattern. It is also a real problem under privacy laws that give a right to erasure (GDPR, CCPA). The spec does disclose it in the notice, which helps, but the button label still misleads.

**What we do:** there are two buttons. **Hide from my history** is the spec's delete, and **Delete permanently** erases the interview for everyone.

### 1.7 A saved interview is not enough to reproduce the old report
- **D2:** "A saved interview is enough to rerun the analyzer offline with a new prompt and compare the new report with the old one."
- **D1 table:** the AI call log saves the "prompt version". The Report record saves the notes, measures and fixes. Neither one saves the prompt itself.

Two problems in one line. "Offline" cannot be literal: the analyzer is an AI call, so a rerun needs a model, a key and a network. What the line can mean is "without the user, from saved data". And comparing the new report with the old one needs the old prompt text and the settings the model was called with; a version string only identifies them if that version's text is kept somewhere, and D1 keeps no such record.

**What we do:** every analysis is its own row (`eval_runs`), storing the prompt version, the model, the build's commit SHA and the full result, so an old run and a new run are comparable and neither overwrites the user's report. Reruns are started from the Eval screen, are admin-only, and are left out of the interview's cost so T3 still describes what one real interview costs. "Offline" is done as the CLI: `npm run cli -- replay <id>`, the same live model call without a browser.

---

## 2. Undefined or ambiguous

### 2.1 "Calendar day" in whose time zone? (A3)
The cap resets "per calendar day" and the UI must show "when it resets", but no time zone is given. Users and the server can be in different zones.

**What we do:** the zone is set with `CAP_TIME_ZONE` (default `America/New_York`). The reset time is shown in the user's local time, and the day boundaries handle DST.

### 2.2 What "length" means once follow-ups exist (S3 + I3)
Short means "3 questions", and every answer gets "1 or 2 follow-ups". So a Short interview has 6–9 answers and can run 27 minutes at the spec's 3 minutes per answer. "When the questions run out" (I7) doesn't say whether follow-ups count.

**What we do:** length counts main questions. Follow-ups are extra and number at least 1 per question and at most 3. That is one more than the spec's 2, on purpose: a third is sometimes what it takes to get to the result. The setup card shows the realistic time range.

### 2.3 Does "each answer" include answers to follow-ups? (F2, F3, F4)
The report needs a note and four measures "for each answer". The spec never says whether a follow-up answer is its own "answer".

**What we do:** yes. Every recorded answer gets its own note and measures, labelled with the question it answers.

### 2.4 "Ended early" with zero answers (I7 + connection lost)
A tab closed before the first answer would be "ended early", and I7 promises "a report on the answers given". That would be a report on nothing.

**What we do:** an interview with no answers is stored as ended early, and asking for its report gets a plain "No answers were recorded, so there is nothing to report on" instead of a report. We never generate an empty report (see the spec's own "never shows … a finished step that did not actually happen").

### 2.5 A failed interview "does not count toward the daily cap"
A3 says "start at most 3 interviews", but this rule counts started interviews that later failed as not started. The cap is really on interviews that didn't fail.

**What we do:** that's exactly how the cap counts.

### 2.6 Team vs. Instructor are two names for one role (A5, A6)
The two roles have identical permissions, so splitting them adds nothing.

**What we do:** both lists are kept (`TEAM_EMAILS`, `INSTRUCTOR_EMAILS`) because the spec asks for them. They grant the same access, and the role is stored for display.

### 2.7 Which transcript is "the transcript"? (I5, check 3)
I5 has a live transcript the user can hide, and H2/check 3 talk about "the transcript". These can be two different things: the live one from the browser and the saved one from server-side speech-to-text.

**What we do:** the server transcript is the record, and it is what the report, history and team view use. The live one is a preview only.

### 2.8 "Landing page" (A1) is not one of the six screens
A1 says "Nothing beyond the landing page works signed out", but no landing page is defined.

**What we do:** the sign-in screen is the landing page.

### 2.9 The AI call log leaves out speech output (D1 table, T3)
The logged steps are "question, follow-up, transcription, report". Speaking the question aloud (TTS) is also a paid AI call when done server-side, so "average AI cost per interview" (T3) undercounts it.

**What we do:** server TTS calls are logged too. The default TTS is the browser's own voice, which is free and needs no log entry.

### 2.10 "Team" and "Instructor" are never defined as anyone
A5 gives the two roles identical permissions, A6 says they are email addresses in a list, and the notice (A4) tells the user that "the team and the instructor can read and hear them to improve the product". Nothing says who these people are, whether the instructor is one person or a set of addresses (A6 implies a set), whether either ever uses the product as a user, or what each is for besides reading data. The notice names a party that has permission over the user's voice, and that party has no name, no contact and no defined limit on what it may do with the recordings. 2.6 covers the redundant permissions; this is the missing definition underneath them.

**What we do:** both lists are environment settings (`TEAM_EMAILS`, `INSTRUCTOR_EMAILS`) granting the same access, with the role stored for display. The notice keeps the spec's wording, and the help page repeats it in the same terms (saved so you can review them, and so the product team and instructor can improve the product).

### 2.11 The two user groups have the same need
- **Primary:** "students and new graduates preparing for internship or first-job interviews."
- **Secondary:** "job seekers changing roles who want to rehearse behavioral questions."

Both are someone rehearsing a behavioral interview for a job they want. The difference is age and work history, not a need, and no requirement follows from it: the same six screens, the same cap, the same report, the same interview type. Target role (S2) already covers the only thing that actually varies, which is what the questions should be about. The split reads as a template heading with nothing under it.

**What we do:** nothing is built for the distinction, and nothing asks the user which group they are in. The setup screen's example roles ("Software intern", "Data analyst") cover both readings.

### 2.12 The rating is collected and then never used
**F5:** "The user rates the report from 1 to 5 and may add a comment. The rating is saved." D1 saves it and T3 averages it. That is the whole contract. The spec never says whether the comment is read by a person or only counted; whether a second rating replaces the first or counts as a second opinion; whether rating is required or optional; what a low rating triggers; or, given that D2 lets the analyzer be rerun, which report version the rating belongs to. A rating that nothing acts on is data the product collects for its own dashboard.

**What we do:** the rating is stored against the exact report the user saw (`grades.report_id`, `source='user'`, `metric='usefulness'`), so a rerun does not inherit it. Rating is optional, and rating a second time replaces the first rather than averaging two opinions; the comment is capped at 2,000 characters. It shows per interview in Team view and in the T3 average, and the team can read the comment. Nothing is triggered by a low score, because the spec names no action and we do not invent one.

### 2.13 At grading time there is nothing to average
**T3:** "A summary shows interviews started, completed and failed; the average report rating; and the average AI cost per interview." **Check 11:** a Team account must show "both users' interviews".

The spec's evaluation half assumes a product in use: its sample numbers (42 started, 35 completed, rating 4.1, $0.38 per interview) describe weeks of real users. The app is submitted and peer-graded in the same window, so when anyone first opens Team view, every interview in it is a test run by the builders or by the graders. Two consequences: the averages are computed over two to five numbers and read like product metrics, and check 11 can only pass if the grader signs in as a second user and takes an interview, which spends that user's daily cap under A3.

**What we do:** each average carries its sample size, so a 4.50 out of two ratings cannot be read as a trend, and the full row list sits under the tiles so the population is visible. Check 11 is met with a second test account.

---

## 3. Measures that aren't really measures

### 3.1 "Rambling" is defined circularly
The "Flagged when" column says "The analyzer judges so." The other three measures are numbers with thresholds. This one is an opinion, and the definition is just "when the AI says so". It can't be tested, and it can't be compared between two analyzer runs (D2).

**What we do:** the analyzer must return a yes/no **and** a quote and a one-sentence reason. For a repeat the quote is the repeated words. A missing result cannot be quoted, so the quote is where the answer stops and the reason says what never came. The quote is checked against the transcript; if it is not there, the app quotes the answer's closing words itself.

### 3.2 "like (as filler)" and "kind of / sort of" can't be counted mechanically
Telling filler "like" from verb "like" ("I'd like to"), and filler "kind of" from "what kind of database", takes context. A word count gets these wrong, and an LLM count isn't reproducible.

**What we do:** "um", "uh" and "basically" are counted exactly. "like" counts only when the word before it doesn't make it a verb or a comparison ("I like", "looks like"). "you know" isn't counted in "do you know", and "I mean" isn't counted in "I mean that". "kind of" and "sort of" are always counted, because the spec lists them and a hedge is a hedge even before a noun. The rules are unit-tested.

### 3.3 Most speech-to-text services delete "um" and "uh"
Check 6 ("say um five times → count is 4, 5 or 6") silently depends on choosing a transcriber that keeps fillers. Whisper and most default STT setups remove them, which gives a count of 0.

**What we do:** the default is Deepgram with `filler_words=true`. A transcriber that strips fillers is marked `keepsFillers=false`, and the report then says filler counts are unavailable rather than showing 0.

### 3.4 "Time to start" punishes the thinking the product protects
The problem statement complains that AI voice modes "cut you off when you pause to think", yet a pause over 10 seconds before speaking is flagged. Taking a moment before a behavioral answer is normal and often advised.

**What we do:** follows the spec (flag over 10 s). The report wording calls it a note rather than an error.

### 3.5 Quotes are required but never required to be real (F2)
"Quotes the transcript at least once": LLMs often invent or paraphrase quotes, and the spec doesn't say the quote must appear in the transcript.

**What we do:** every quote is checked word for word against the transcript (ignoring case and punctuation). The analyzer's retry prompt lists any quote that failed the check. If a quote still isn't real, it's replaced by a sentence taken from the transcript, so a quote the user never said is never shown.

---

## 4. Signs of AI writing or an unfilled template

- **Byline "@Someone".** The header reads "Dec 8, 2026 · @Someone": a placeholder mention nobody replaced.
- **"There are six screens"** is followed by six one-line captions that repeat the requirements below them almost word for word (for example, "History is the user's own list. Delete only removes an interview from this list."). This is typical generated padding.
- **The mic check "proves the microphone works" (Screens).** A level meter shows that sound arrives. It doesn't prove the speech can be transcribed. The confident wording is overclaiming.
- **P5 "All traffic is over HTTPS"** is listed as a requirement, but every modern host does this by default. It's filler that makes the list look thorough.
- **"The product is for practice. It does not replace a real interviewer."** This disclaimer has no requirement or UI attached to it.
- **Check 10 "No content is shown"** doesn't say *how*. Returning 403 ("forbidden") instead of 404 ("not found") tells an attacker the interview exists. We return 404.
- **The rhythm of short declaratives.** Many lines follow the same shape: "X. Y never Z." For example, "A failure is always reported as a failure. The product never shows …". The meaning is fine, but the sameness reads as generated text.

---

## 5. Spec items that do not belong in v1

The sections above are about lines that are wrong. This one is about lines that
are right and still don't belong in this version: work whose only reader is a
product that does not exist yet.

The test applied to each item is the spec's own. v1 is defined as "done when
every check below passes", so an item that appears in no acceptance check and
that no user in v1 acts on is scope from a later version. Where an item *is*
graded, it is named as such, because then cutting it would fail the assignment
rather than simplify the product.

The larger problem is not the individual items. Several of them are not basic
functionality in any sense: they are the dashboards, the metrics and the
evaluation harness a team builds *around* a product that already has users. The
spec puts them in the same numbered list, at the same weight, as the user
speaking an answer aloud, and never says which is which (5.9).

### 5.1 The report rating (F5)
The spec asks the user to rate the report 1–5 with a comment. No acceptance
check reads the rating, and section 2.12 shows nothing in the spec acts on it:
no one is told to read the comments, no threshold triggers anything (see 2.12).
A rating's value is the population it averages over, and in v1 that population
is two to five interviews taken by the builders and the graders (2.13). The
feature exists so the Team view has something to average.

**What we do:** it is built (`grades`, `metric='usefulness'`, tied to the report
version) because it costs one small form and check 11's Team view reads better
with it. It is the clearest case in the spec of a feature shipped before the
thing that makes it meaningful.

### 5.2 T3's averages, and the AI cost per interview
The summary tile asks for the average report rating and the average AI cost per
interview. Both are product-operations metrics. Cost per interview matters when
you are deciding whether to charge for the product or switch providers; in v1
the total is a few dollars and the model list is already configurable. Neither
average is in any acceptance check. The spec's own sample numbers (42 started,
rating 4.1, $0.38) are months of use, not a submission.

**What we do:** built, as plain tiles, each showing the number of interviews and
ratings behind it, and the full row list underneath (2.13). The cost figure is
right, because the AI call log already records price per call (2.9), so the tile
is free once the log exists.

### 5.3 D2: rerun the analyzer with a new prompt and compare reports
This is prompt engineering infrastructure, not a user feature. To use it you
need a corpus of real interviews, the prompt text of each past version, and the
settings each run used — which is why 1.7 finds two holes in the sentence. No
acceptance check touches it, and in v1 the corpus is a handful of test
interviews whose old reports no one needs to re-read.

**What we do:** built narrowly, as `eval_runs` plus an admin-only Eval screen
and `npm run cli -- replay <id>` (1.7). It is the one item here we would have
deferred if the app were ours to scope: the interviewer and analyzer prompts
will be rewritten more than once, so the ability to compare two runs earns its
keep during development, but it is a builder's tool that happens to live inside
the product.

### 5.4 Instructor and Team as two roles (A5, A6)
Two named roles with identical permissions and no check that distinguishes
them (2.6), and no definition of who either is (2.10). The notice tells the user
"the team and the instructor can read and hear them" — that sentence needs both
words; the product needs one staff role. A second role is a second list, a
second branch on the role check, and a second thing to explain in the help page,
for one extra word on the notice.

**What we do:** both lists are read (`TEAM_EMAILS`, `INSTRUCTOR_EMAILS`) and the
role is stored for display; access is one check (`isStaff`). We keep the two
names because the notice and the setup copy use them, and we build nothing
behind the difference.

### 5.5 The live transcript (I5)
I5 wants a live transcript the user can hide. The report, History, Team view and
every measure use the *server's* transcript. The live one is the browser's own
speech recognition, a second transcriber producing a second version of the same
answer — the cause of 2.7, and the only piece of the product that does not work
in Firefox (1.5). No acceptance check reads it. It is a comfort feature that
duplicates the record.

**What we do:** kept, because watching your words appear is reassurance while
speaking, and it is free (the browser does it). It is labelled a preview wherever
it can differ from the record, and Practice mode shows it while Interview mode
keeps it off by default (DECISIONS 5).
If v1 had to lose one screen element, this is the one to lose.

### 5.6 I4's "starts speaking within 5 seconds"
An unmeasurable promise. Nothing in the spec says how it is verified, no
acceptance check tests it, and it is a latency floor on a language model call
followed by a text-to-speech call. Cancelling a turn late, retrying a provider,
or a cold start on a serverless worker all break it, and none of those are under
the app's control. A requirement the builder cannot meet on a bad day is worse
than no requirement: it is unfalsifiable in the report and false in practice.

**What we do:** the app streams the question as soon as the model's first
tokens land and speaks it as audio arrives, so it is as fast as the provider
allows. We do not claim the 5 seconds anywhere.

### 5.7 Per-answer audio files and per-answer playback (D1, H2, P2)
Check 8 asks that audio playback is "there and unchanged" after signing back in.
It does not ask for one file per answer. Per-answer audio means one stored
object per turn, one access rule per object, one expiry or purge rule per object,
and one row per turn carrying a key — three times the storage and a much larger
surface for P2's "not publicly reachable" to be wrong on. The transcript already
identifies each answer, and one recording per interview satisfies check 8.

**What we do:** per-answer audio, because the report highlights a span of an
answer (a filler cluster, a slow start) and playback that starts at that moment
is what makes the measure checkable by the user. Recorded as a choice we would
revisit: it is the most expensive part of the data model for the least-graded
feature.

### 5.8 What the items above cost, taken together
The spec's evaluation half — ratings (F5), averages (T3), AI cost accounting,
the AI call log (D1), export (T2), the second role (A5/A6) and the rerun rig
(D2) — is a product-metrics surface bolted onto a practice tool. Its data in v1
is a few test interviews. It is also the source of problems that are not scope
problems: the soft delete that pretends to delete, because the team keeps a copy
(1.6); the averages that read like a trend out of two numbers (2.13); the notice
that names a party with no definition (2.10); and the two holes in D2 (1.7).

**What we do:** keep the parts a check grades — Team view, the AI call log, the
export (check 11) and the soft delete (check 13) — and say plainly in the app
what the rest is: sample sizes on every average, "deleted by user" shown in
Team view, and the comment box described as a note to the team.

And the spec's own out-of-scope list is wrong in both directions. It excludes
"feedback on vocal tone and delivery" while three of its four measures are
delivery (1.3), and "technical or role-specific interviews" while S2 lets the
user type a role the questions must fit. It includes none of 5.1–5.7.

### 5.9 Most of the list is not basic functionality, and the spec never says which parts are

The requirements arrive in one flat numbered list, so every line looks like
every other line. Split by what the software is actually for, there are three
kinds:

**The core loop.** What the user does: sign in, accept the notice, set up,
answer by voice, read the report, reopen the interview from History. Remove any
one and there is no product. This is what "basic functionality" means, and it is
six of the spec's own user-flow steps.

**Guardrails.** A3's daily cap, A4's notice, P1–P5, and the six failure cases.
Not features, and not optional either: they exist because real recordings and
real money are involved, and the thing each one guards against happens on the
first day — a transcript at a guessable URL (P1), a recording that never stops
(I6), a bill from a retry loop. Guardrails are the part of a spec that must not
be deferred with the features.

**Everything else.** The second staff role (A5, A6), the report rating (F5), Team
view with its averages and export (T1–T3), the prompt-rerun rig (D2), and the AI
call log's token, cost and latency columns (D1). These are internal tools: a
dashboard, an analytics table, an evaluation harness. No one practising an
interview touches any of them, and none of them makes the interview or the
report better in this version.

Counted against the spec's own numbering, the third kind is 7 of its 35 numbered
requirements — A5, A6, D2, F5, T1, T2, T3 — one line in five. Of the 14
acceptance checks, exactly one (check 11) covers that half, and it is where the
whole Team view comes in.

The style hides the split. Every line is one declarative sentence in the same
table, so "Answers are by voice only" (I2) and "the average AI cost per
interview" (T3) carry identical weight, and the same rhythm makes a metrics
tile read like a product requirement. The one place the spec tries to mark what
is optional is its "Not required in v1" list, and 5.8 shows that list flags the
wrong things in both directions.

Two consequences worth acting on:

- **"Later version" and "not the product" are different destinations.** The
  rating (5.1) is genuinely v2: it means something the day there are users. The
  cost accounting (5.2) and the prompt reruns (5.3) are not v2 either — they are
  developer tooling, which belongs in the repository and the terminal and has no
  reason to appear on a requirement list next to the interview screen.
- **The spec mixes the two inside its own user flow.** The fifth of its six steps
  reads "Read the report, then rate how useful it was": a practice step with a
  metrics call welded onto the end of it. That single clause is how a product
  acquires a dashboard it never needed.

Drawn honestly, v1 is: sign in, the notice, setup, the voice interview with
follow-ups, the report, and History — plus the cap, the privacy rules and the
failure cases. That is five of the six screens. Team view stays because
check 11 grades it, but it is the one screen the spec could have left out and
lost nothing a user of the product would notice.

## 6. Summary of decisions

| Issue | Decision |
|---|---|
| 3:00 stop vs "only Done answering" | auto-submit at 10:00, marked `timedOut` |
| Cap time zone | `CAP_TIME_ZONE`, DST-safe |
| Report AI failure | interview keeps its status; unlimited Retry |
| Phones / Firefox | supported (server-side STT) |
| Follow-up answers | each gets its own note + measures |
| Rambling | flag only with a verified quote |
| Fillers | Deepgram with fillers kept; "unavailable" rather than 0 |
| Fake quotes | verified against the transcript |
| Delete | two buttons: hide (team keeps it) and delete permanently |
| Other users' interviews | 404, not 403 |
| Team vs Instructor | same access, role kept for display; neither is defined anywhere (2.6, 2.10) |
| Primary vs secondary users | no difference is built, because there is none to build (2.11) |
| Report rating | tied to the report version, optional, replaces on re-rate, triggers nothing (2.12) |
| T3 averages / check 11 | averages show their sample size; second account for check 11 (2.13) |
| Rerun the analyzer (D2) | `eval_runs` stores prompt version + model + commit SHA; CLI `replay` for "offline" (1.7) |
| Report rating (F5) | not v1 work; ungraded, nothing acts on it (5.1) |
| T3 averages and AI cost | not v1 work; shown with sample sizes (5.2) |
| Rerun and compare runs (D2) | not v1 work; built narrowly as builder tooling (5.3) |
| Team + Instructor roles | not v1 work; one `isStaff` check, two names (5.4) |
| Live transcript (I5) | not v1 work; kept as a free preview, first thing to cut (5.5) |
| "Speaks within 5 seconds" (I4) | unmeasurable, ungraded, never claimed (5.6) |
| Per-answer audio | more than check 8 needs; kept for span-level playback (5.7) |
| Scope overall | 7 of 35 requirements are internal tools, not basic functionality; guardrails are not optional (5.9) |
