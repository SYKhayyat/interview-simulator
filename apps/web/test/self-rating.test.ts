// When the self-rating card is shown (§4.2): the owner, a finished interview,
// an answer they have not scored, and no Skip. A report that has not been
// produced yet counts as "ask me now", because it is produced by opening it.
import { expect, it } from 'vitest';
import type { Grade } from '@isim/core';
import { shouldAskSelfRating, type Askable } from '../src/screens/report/self-rating-rule.ts';

const score = (turnId: string, n = 3): Grade => ({
  id: `s-${turnId}`, interviewId: 'i1', target: { kind: 'turn', turnId }, source: 'user', author: 'u1',
  metric: 'self_score', score: n, label: null, comment: null, reportId: 'r1', createdAt: '2026-01-01T00:00:00.000Z',
});

const view = (o: Partial<Askable> = {}): Askable => ({
  interview: { ownerId: 'u1', status: 'completed' },
  report: { status: 'ready' },
  turns: [{ id: 't1', answer: {} }, { id: 't2', answer: {} }],
  feedback: [],
  ...o,
});

it('asks the owner once, about a finished interview with a report', () => {
  expect(shouldAskSelfRating(view(), 'u1', false)).toBe(true);
  // Someone else's report, or one still being recorded: never.
  expect(shouldAskSelfRating(view(), 'u2', false)).toBe(false);
  expect(shouldAskSelfRating(view({ interview: { ownerId: 'u1', status: 'in_progress' } }), 'u1', false)).toBe(false);
  // Nothing to rate, or a report that failed and can never be read: not asked.
  expect(shouldAskSelfRating(view({ report: { status: 'failed' } }), 'u1', false)).toBe(false);
  expect(shouldAskSelfRating(view({ turns: [{ id: 't1', answer: null }] }), 'u1', false)).toBe(false);
});

it('asks before the report exists, because opening the page is what produces it', () => {
  // The bug wave-1 found: the report is made on first view, so a fresh interview
  // (and every drill, whose report is always new) used to skip the card entirely
  // and show our scores first.
  expect(shouldAskSelfRating(view({ report: null }), 'u1', false)).toBe(true);
  // A one-question drill is the same rule: one answer, no report yet.
  expect(shouldAskSelfRating(view({ report: null, turns: [{ id: 'd1', answer: {} }] }), 'u1', false)).toBe(true);
  // And a drill that has already been scored is not asked again.
  expect(shouldAskSelfRating(view({ report: null, turns: [{ id: 'd1', answer: {} }], feedback: [score('d1')] }), 'u1', false)).toBe(false);
});

it('stops asking once every answer has a score, or when it was skipped', () => {
  expect(shouldAskSelfRating(view({ feedback: [score('t1'), score('t2')] }), 'u1', false)).toBe(false);
  expect(shouldAskSelfRating(view({ feedback: [score('t1')] }), 'u1', false)).toBe(true);
  expect(shouldAskSelfRating(view(), 'u1', true)).toBe(false);
  // A team grade or an objection is not their own score.
  const other: Grade = { ...score('t1'), source: 'team', metric: 'quality' };
  expect(shouldAskSelfRating(view({ feedback: [other] }), 'u1', false)).toBe(true);
});
