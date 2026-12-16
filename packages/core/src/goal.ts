// The goal picked at a check-in: one habit the app measures, before the
// check-in and after it. Only the two numbers are given. A few answers on each
// side are too few to call it better or worse.
import { aggregate } from './aggregate.ts';
import type { AnswerFeedback, GoalId, GoalResult, InterviewAggregate, TraceEvent } from './types.ts';

const round1 = (n: number) => Math.round(n * 10) / 10;

/** The goals offered at a check-in. Each is one measure. */
export const GOALS: readonly { id: GoalId; label: string; of: (a: InterviewAggregate, answers: AnswerFeedback[]) => number | null }[] = [
  { id: 'fillers', label: 'Fewer filler words', of: (a) => a.fillerPerMinute },
  { id: 'shorter', label: 'Shorter answers', of: (a) => a.medianAnswerLengthMs },
  // Per answer: the two sides rarely have the same number of answers, so a total would not compare.
  // Answers with no word timings have no silences to count, which is not the same as none.
  {
    id: 'silences', label: 'Fewer long silences', of: (a, answers) => {
      const timed = answers.filter((x) => x.measures.pauses != null).length;
      return timed ? round1(a.pauses / timed) : null;
    },
  },
  { id: 'start', label: 'Start sooner', of: (a) => a.medianTimeToStartMs },
];

/** The goal's measure on each side of the check-in; null on a side with no answers or nothing measured. */
export function goalResult(id: GoalId, answers: AnswerFeedback[], splitAt: number): GoalResult {
  const goal = GOALS.find((g) => g.id === id)!;
  const side = (part: AnswerFeedback[]) => (part.length ? goal.of(aggregate(part), part) : null);
  return { id, splitAt, before: side(answers.slice(0, splitAt)), after: side(answers.slice(splitAt)) };
}

/**
 * The first check-in where a goal was picked, from the interview's own
 * timeline: how many answers were in when it opened, and the goal. The client
 * records both as events, so nothing new has to be stored or migrated.
 */
export function goalMark(events: TraceEvent[]): { splitAt: number; goal: GoalId } | null {
  const marks: { splitAt: number; goal: GoalId | null }[] = [];
  let open: (typeof marks)[number] | null = null;
  for (const e of [...events].sort((a, b) => a.at.localeCompare(b.at))) {
    if (e.type === 'checkpoint_opened') {
      const splitAt = Math.round(Number(e.data?.answered));
      open = Number.isFinite(splitAt) && splitAt > 0 ? { splitAt, goal: null } : null;
      if (open) marks.push(open);
    } else if (open && e.type === 'checkpoint_goal') {
      // Changing one's mind at the same check-in is allowed: the last pick counts.
      open.goal = GOALS.find((g) => g.id === e.data?.goal)?.id ?? null;
    }
  }
  const mark = marks.find((m) => m.goal);
  return mark?.goal ? { splitAt: mark.splitAt, goal: mark.goal } : null;
}
