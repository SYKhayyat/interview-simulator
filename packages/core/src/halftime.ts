// The interview split at the check-in: what the measures said before the
// candidate stopped to look, and what they say after. This is the one comparison
// the app can make that no other tool can — the stop itself is the divider, so
// it works whether or not they said what they meant to change.
import { aggregate } from './aggregate.ts';
import type { AnswerFeedback, GoalId, GoalResult, Halftime, InterviewAggregate, TraceEvent } from './types.ts';

const round1 = (n: number) => Math.round(n * 10) / 10;

/** Silences in an average answer: the halves rarely have the same number of answers, so a total would not compare. */
export const pausesPerAnswer = (a: InterviewAggregate): number => (a.answers ? round1(a.pauses / a.answers) : 0);

/** The goals offered at a check-in. Each is one measure, and lower is better for all of them. */
export const GOALS: readonly { id: GoalId; label: string; of: (a: InterviewAggregate) => number | null }[] = [
  { id: 'fillers', label: 'Fewer filler words', of: (a) => a.fillerPerMinute },
  { id: 'shorter', label: 'Shorter answers', of: (a) => a.medianAnswerLengthMs },
  { id: 'silences', label: 'Fewer long silences', of: pausesPerAnswer },
  { id: 'start', label: 'Start sooner', of: (a) => a.medianTimeToStartMs },
];

/** A tenth either way is noise; past that the direction is worth naming. */
export const HALFTIME_MOVE = 0.1;

/** Whether the goal was met: the measure came down by more than noise, or there was none of it left. */
export function goalResult(id: GoalId, before: InterviewAggregate, after: InterviewAggregate): GoalResult | null {
  const goal = GOALS.find((g) => g.id === id);
  if (!goal) return null;
  const [b, a] = [goal.of(before), goal.of(after)];
  return { id, before: b, after: a, met: b === null || a === null ? null : a === 0 || a < b * (1 - HALFTIME_MOVE) };
}

/**
 * The two halves, or null when the split leaves one side empty: a check-in
 * before the first answer or after the last says nothing about progress.
 */
export function halftimeOf(answers: AnswerFeedback[], splitAt: number, note: string | null = null, goal: GoalId | null = null): Halftime | null {
  if (!Number.isInteger(splitAt) || splitAt <= 0 || splitAt >= answers.length) return null;
  const before = aggregate(answers.slice(0, splitAt));
  const after = aggregate(answers.slice(splitAt));
  return {
    splitAt, before, after,
    note: note?.trim() ? note.trim() : null,
    ...(goal ? { goal: goalResult(goal, before, after) } : {}),
  };
}

/**
 * The check-in the report is split at, from the interview's own timeline: how
 * many answers were in when it opened, and the goal and note given at it (if
 * any). The client records each as an event, so nothing new has to be stored or
 * migrated. With several check-ins it is the first one where something was
 * chosen, a goal before a note, because that is the moment they meant to change;
 * with nothing chosen at any, the first.
 */
export function checkInMark(events: TraceEvent[]): { splitAt: number; note: string | null; goal: GoalId | null } | null {
  const marks: { splitAt: number; note: string | null; goal: GoalId | null }[] = [];
  let open: (typeof marks)[number] | null = null;
  for (const e of [...events].sort((a, b) => a.at.localeCompare(b.at))) {
    if (e.type === 'checkpoint_opened') {
      const splitAt = Math.round(Number(e.data?.answered));
      open = Number.isFinite(splitAt) && splitAt > 0 ? { splitAt, note: null, goal: null } : null;
      if (open) marks.push(open);
    } else if (open && e.type === 'checkpoint_note') {
      const text = e.data?.text;
      if (typeof text === 'string' && text.trim()) open.note ??= text.trim().slice(0, 240);
    } else if (open && e.type === 'checkpoint_goal') {
      // Changing one's mind at the same check-in is allowed: the last pick counts.
      open.goal = GOALS.find((g) => g.id === e.data?.goal)?.id ?? null;
    }
  }
  return marks.find((m) => m.goal) ?? marks.find((m) => m.note) ?? marks[0] ?? null;
}
