# 3. Answer it again (§4.1)

**Goal:** from a fix or an answer, one click asks the same question again, then shows the
old and new attempts side by side.

**Decisions**
- A drill is an ordinary interview: practice mode, one main question, the original wording
  word for word, and no follow-ups. That reuses recording, limits, reports and deletion.
- It counts as one question against the daily limit, and its report counts as a report.
- Only main questions can be drilled. From a follow-up, drill its main question.
- "A close variant" of the question is left for later.

**Build**
- Migration 0006: nullable `drill_interview_id` and `drill_turn_id` on `interviews`.
- `simulator.ts` `start`: accept `drillOf: { interviewId, turnId }`. Check that the caller
  owns the source and that the turn belongs to it. Copy the role. Store the copied prompt
  as the first turn, with no call to the interviewer model.
- The flow ends after that one answer. Put this rule in `planNext`, so every interviewer
  obeys it, and test it there.
- "Answer it again" on each answer and fix. It goes straight to the live screen with the
  usual microphone check.
- The drill's report opens with the comparison: fillers per minute, length, pace, time to
  start, STAR parts, score. Show earlier attempts at the same question too.
- History labels drills.

**Traps**
- The comparison is arithmetic on stored measures, done in `packages/core`. No AI verdict.
- A missing number shows as "not measured", never 0. Use a neutral word when a change is
  neither better nor worse: a shorter answer is not always an improvement.
- If the source is deleted, the drill must still open, without the comparison.
- A drill of a drill points to the original, so attempts form one list.
- Leave drills out of trends, or mark them, so one-question runs do not distort the lines.
- `apps/agent` uses the same `start`; keep it working.

**Done when:** tests cover another user's interview being refused, the exact wording, the
interviewer model not being called, no follow-up, the daily limit, and a deleted source.
