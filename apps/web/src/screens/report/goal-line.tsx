// The goal picked at a check-in, as its two numbers. A few answers on each side
// are too few to call it met or missed, so the line doesn't.
import type { GoalId, GoalResult } from '@isim/core';
import { duration, seconds } from '../../lib/format.ts';

const SAY: Record<GoalId, { goal: string; value: (v: number) => string; unit: string }> = {
  fillers: { goal: 'fewer filler words', value: String, unit: 'a minute' },
  shorter: { goal: 'shorter answers', value: duration, unit: 'for a typical answer' },
  silences: { goal: 'fewer long silences', value: String, unit: 'an answer' },
  start: { goal: 'to start sooner', value: seconds, unit: 'to your first word' },
};

export function goalSentence({ id, before, after }: GoalResult): string {
  const { goal, value, unit } = SAY[id];
  if (before === null || after === null) return `Your goal was ${goal}, but it couldn't be measured on both sides of the check-in.`;
  return `Your goal was ${goal}: ${value(before)} ${unit} before, ${value(after)} after.`;
}

/** Nothing without a goal, or for a filler goal when the transcriber drops fillers. */
export function GoalLine(props: { goal: GoalResult | null | undefined; keepsFillers: boolean }) {
  if (!props.goal || (props.goal.id === 'fillers' && !props.keepsFillers)) return null;
  return <p class="card">{goalSentence(props.goal)}</p>;
}
