# Problems in the v1 spec

The assignment asks us to list the parts of the spec that don't make sense:
places where it contradicts itself, leaves something undefined, or reads like
text an AI generated without anyone checking it. Each item quotes the spec,
explains the problem, and says what this app does about it.

Item IDs (A3, I6, ...) are the spec's own.

---

## 1. Contradictions

### 1.1 "A turn ends only on Done answering" vs. a 3-minute hard stop
- **I2:** "A turn ends only when the user clicks Done answering. A pause never ends it."
- **Screens:** "the turn ends only on Done answering."
- **I6:** "An answer may run 3 minutes. The user is warned at 2:30, and the turn ends at 3:00."

Both can't be true. The word "only" is wrong because I6 adds a second way to end a turn.

**What we do:** I6 wins. At 3:00 the answer is submitted automatically and marked `timedOut`, so the report can say so. A pause still never ends a turn.

### 1.2 The answer is flagged as too long before the user is warned
- **Measures:** answer length is flagged when it runs "over 2 minutes".
- **I6:** the warning comes at 2:30.

An answer gets flagged as too long 30 seconds before the user hears anything about it. The warning should come before the flag threshold, or the threshold should be 3:00.

**What we do:** both numbers follow the spec. The interview screen also shows a running timer, so the user can see 2:00 coming.

### 1.3 Delivery feedback is the problem being solved, and also out of scope
- **Problem:** today's AI voice modes "say nothing about your delivery."
- **Not required in v1:** "Feedback on vocal tone and delivery."

Three of the four measures (fillers, answer length, time to start) are delivery feedback, so this line contradicts the report section.

**What we do:** we read "delivery" in the out-of-scope list as tone of voice and prosody only. Those aren't analyzed. Fillers and timing are.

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

**What we do:** the button says **Remove from history**, and the confirmation repeats the notice's wording.

---

## 2. Undefined or ambiguous

### 2.1 "Calendar day" in whose time zone? (A3)
The cap resets "per calendar day" and the UI must show "when it resets", but no time zone is given. Users and the server can be in different zones.

**What we do:** the zone is set with `CAP_TIME_ZONE` (default `America/New_York`). The reset time is shown in the user's local time, and the day boundaries handle DST.

### 2.2 What "length" means once follow-ups exist (S3 + I3)
Short means "3 questions", and every answer gets "1 or 2 follow-ups". So a Short interview has 6–9 answers and can run 27 minutes at 3 minutes per answer. "When the questions run out" (I7) doesn't say whether follow-ups count.

**What we do:** length counts main questions. Follow-ups are extra and are capped at 1–2 per question as the spec says. The setup card shows the realistic time range.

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

---

## 3. Measures that aren't really measures

### 3.1 "Rambling" is defined circularly
The "Flagged when" column says "The analyzer judges so." The other three measures are numbers with thresholds. This one is an opinion, and the definition is just "when the AI says so". It can't be tested, and it can't be compared between two analyzer runs (D2).

**What we do:** the analyzer must return a yes/no **and** a quote showing the repetition or the missing result. The quote is checked against the transcript, and a flag without a real quote is dropped.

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

## 5. Summary of decisions

| Issue | Decision |
|---|---|
| 3:00 stop vs "only Done answering" | auto-submit at 3:00, marked `timedOut` |
| Cap time zone | `CAP_TIME_ZONE`, DST-safe |
| Report AI failure | interview keeps its status; unlimited Retry |
| Phones / Firefox | supported (server-side STT) |
| Follow-up answers | each gets its own note + measures |
| Rambling | flag only with a verified quote |
| Fillers | Deepgram with fillers kept; "unavailable" rather than 0 |
| Fake quotes | verified against the transcript |
| Delete | "Remove from history"; data kept as disclosed |
| Other users' interviews | 404, not 403 |
