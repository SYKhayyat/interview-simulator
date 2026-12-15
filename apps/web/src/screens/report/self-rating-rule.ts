// The rule for when the self-rating card is shown, kept out of the component so
// it can be tested without a browser (§4.2): the owner, a finished interview,
// an answer they have not scored yet, and no Skip. A repeat of one question (a
// drill) never gets the card: it has QuickSelfRating, one line while its report is written.
//
// The report is deliberately allowed to be missing: a report is produced the
// first time one is opened, so a freshly finished interview would otherwise
// skip the step completely and show our scores first.
// A report that exists and failed is a different case: there is nothing to read,
// so nobody is asked to guess a score before an error message.
import type { Grade } from '@isim/core';

export interface Askable {
  interview: { ownerId: string; status: string; drillTurnId?: string | null };
  report: { status: string } | null;
  turns: { id: string; answer: unknown }[];
  feedback: Grade[];
}

export function shouldAskSelfRating(view: Askable, accountId: string, skipped: boolean): boolean {
  if (skipped) return false;
  if (view.interview.ownerId !== accountId) return false;
  if (view.interview.status === 'in_progress') return false;
  if (view.interview.drillTurnId) return false;
  if (view.report?.status === 'failed') return false;
  const answered = view.turns.filter((t) => t.answer);
  if (answered.length === 0) return false;
  const scored = new Set(view.feedback
    .filter((g) => g.source === 'user' && g.metric === 'self_score' && g.target.kind === 'turn')
    .map((g) => (g.target.kind === 'turn' ? g.target.turnId : '')));
  return answered.some((t) => !scored.has(t.id));
}
