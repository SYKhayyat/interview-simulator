# 8. Interview formats (§4.9, §4.16, and §4.10 if approved)

**Goal:** practise the formats people really meet. One commit per format.

**Build: one-way video-style format (§4.9)**
- A format choice on setup: the question is shown and spoken, a thinking countdown (30 s),
  then a timed recording (2 min), with no follow-ups and no second try.
- The flow rule goes in `planNext`. Add a short checklist about talking to a camera.
- Still audio only. Say so, and present it as "know the format before you face it".

**Build: off-track nudge (§4.16), practice mode only**
- When an answer runs well past its expected maximum (suggest 1.5 times), the interviewer
  cuts in once: "Let me stop you there. What was the result?"
- Prefer recorded lines like the existing acknowledgements, to avoid a wait.
- The user can turn it off. Record the exception in DECISIONS.md.

**Build: pushback persona (§4.10): only if the user has approved it**
- It reopens `PLAN-REPORT-INTELLIGENCE.md` §7 Q3. If the line below still says "not
  decided", leave it out.
- An opt-in style: follow-ups challenge the claim ("what part of that was you?"),
  skeptical but never rude, and never about the person. Prompt version bump.
- **Decision: not decided.**

**Migration 0010:** nullable `format` and `style` on `interviews`, only as needed.

**Traps**
- The interviewer has one voice, so two sounds can never play at once. The nudge goes
  through that same path, and its own sound must not end up in the user's measures.
- The nudge fires in a pause between words, not mid-word, and never in interview mode.
- A nudged answer was cut short by us: do not also flag it as ending without a result.
- Thinking time in the one-way format is not a slow start.
- Countdown state must survive a page reload without giving extra time.
- The 10:00 hard stop still applies. Limit the question count so the format fits.

**Done when:** tests cover no follow-ups in one-way, the nudge never in interview mode and
at most once per answer, and the measures after a nudge. Someone has tried both with a
real microphone.
