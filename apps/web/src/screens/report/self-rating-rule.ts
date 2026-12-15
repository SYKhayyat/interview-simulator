// The rule for when the self-rating card is shown, kept out of the component so
// it can be tested without a browser (§4.2): the owner, a finished interview,
// a report to read, at least one answer they have not scored yet, and no Skip.
import type { Grade } from '@isim/core';

export interface Askable {
  interview: { ownerId: string; status: string };
  report: { status: string } | null;
  turns: { id: string; answer: unknown }[];
  feedback: Grade[];
}

export function shouldAskSelfRating(view: Askable, accountId: string, skipped: boolean): boolean {
  if (skipped) return false;
  if (view.interview.ownerId !== accountId) return false;
  if (view.interview.status === 'in_progress') return false;
  if (view.report?.status !== 'ready') return false;
  const answered = view.turns.filter((t) => t.answer);
  if (answered.length === 0) return false;
  const scored = new Set(view.feedback
    .filter((g) => g.source === 'user' && g.metric === 'self_score' && g.target.kind === 'turn')
    .map((g) => (g.target.kind === 'turn' ? g.target.turnId : '')));
  return answered.some((t) => !scored.has(t.id));
}
