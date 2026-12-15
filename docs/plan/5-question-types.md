# 5. Question types and history per type (§4.5, §4.13)

**Goal:** interviews sound like real ones, and history shows progress by kind of question.

**Decisions**
- Types: `opener`, `motivation`, `behavioral`, `situational`, `closing`.
- Themes, for behavioral and situational only: `conflict`, `failure`, `leadership`,
  `teamwork`, `pressure`, `achievement`, `other`. Family 7 reuses this list.
- Code chooses the type and the model writes the words. The plan is a pure function beside
  `planNext`, fully tested.
- With 3 or more questions, in both modes, the candidate ticks the kinds they want on the
  setup screen. Behavioral is always in. Untouched, practice is behavioral only and an
  interview is a mix that grows with its length. Opener and motivation count as main questions.
- The closing turn ("what would you like to ask me?") is one of the kinds. It is extra, has
  no follow-up, and gets brief feedback only. The interviewer answers it out loud.

**Build**
- Migration 0007: nullable `question_type` and `theme` on `turns`. Null reads as behavioral.
- Interviewer prompt, with a version bump: today it allows only past-situation questions.
  Give it rules per type, and have it return the theme.
- Add each type to the fallback question bank.
- Analyzer prompt, with a version bump: judge each type on its own terms.
- History: group answers by theme, with fillers per minute and result stated over time.

**Traps**
- STAR fits behavioral answers only. Other types must not be marked down for a missing
  situation or result, in the rules (`star.ts`, `analyzers.ts`) as well as the prompt.
- Expected answer lengths are per question. Check them for the opener and closing.
- The closing turn affects the 10:00 limit, the daily count and `mainIndex`. It must not
  use up quota or count as an unanswered question.
- Drills copy the type and theme of the question they repeat.
- An unknown theme from the model becomes `other`; it never fails the turn.
- Show a trend only from two answers up.

**Done when:** tests cover the plan for 1, 2, 3, 5 and 10 questions in both modes, old
turns without a type, and an opener with no STAR penalty. Run the eval screen on old and
new prompts and put the result in the PR.
