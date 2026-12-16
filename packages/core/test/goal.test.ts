// The goal picked at a check-in: its measure on each side, and which check-in counts.
import { describe, expect, it } from 'vitest';
import { goalMark, goalResult } from '../src/index.ts';
import type { AnswerFeedback, Measures, TraceEvent } from '../src/types.ts';

const measures = (o: Partial<Measures> = {}): Measures => ({
  fillerCount: 0, fillerPerMinute: 0, fillers: [], answerLengthMs: 60_000, timeToStartMs: 1_000,
  wordCount: 140, wordsPerMinute: 140, pauses: [], repeats: [],
  flags: { fillers: false, tooShort: false, tooLong: false, slowStart: false, rambling: false, tooFast: false, tooSlow: false, longPause: false, repeats: false },
  rambling: { flagged: false, quote: null, reason: null },
  ...o,
});

const answer = (turnId: string, m: Partial<Measures> = {}): AnswerFeedback => ({ turnId, note: '', quotes: [], measures: measures(m) });

const event = (type: string, at: string, data: Record<string, unknown> = {}): TraceEvent =>
  ({ id: `${type}-${at}`, interviewId: 'i1', at, type, turnId: null, data });

describe('goalResult', () => {
  it('measures the goal before and after the check-in', () => {
    // The rate comes from the fillers over the talking time of each side: a minute each.
    const fillers = [answer('a1', { fillerCount: 10 }), answer('a2', { fillerCount: 8 }), answer('a3', { fillerCount: 2 }), answer('a4', { fillerCount: 1 })];
    expect(goalResult('fillers', fillers, 2)).toEqual({ id: 'fillers', splitAt: 2, before: 9, after: 1.5 });
    expect(goalResult('shorter', [answer('a1', { answerLengthMs: 120_000 }), answer('a2')], 1)).toEqual({ id: 'shorter', splitAt: 1, before: 120_000, after: 60_000 });
    expect(goalResult('start', [answer('a1', { timeToStartMs: 3_000 }), answer('a2')], 1)).toEqual({ id: 'start', splitAt: 1, before: 3_000, after: 1_000 });
  });

  it('counts silences per answer, so sides of different sizes compare', () => {
    const pause = { afterWordIndex: 1, ms: 2500 } as never;
    const answers = ['a1', 'a2', 'a3', 'a4', 'a5'].map((id) => answer(id, { pauses: [pause] }));
    expect(goalResult('silences', answers, 2)).toMatchObject({ before: 1, after: 1 });
  });

  it('gives null for a side that was not measured or has no answers', () => {
    expect(goalResult('start', [answer('a1', { timeToStartMs: null }), answer('a2')], 1)).toMatchObject({ before: null, after: 1_000 });
    // A typed answer has no word timings: no silences were counted, which is not zero silences.
    expect(goalResult('silences', [answer('a1', { pauses: null }), answer('a2')], 1)).toMatchObject({ before: null, after: 0 });
    for (const id of ['fillers', 'shorter', 'silences', 'start'] as const) {
      const r = goalResult(id, [answer('a1'), answer('a2')], 2);
      expect(r.before).not.toBeNull();
      expect(r.after).toBeNull();
    }
  });
});

describe('goalMark', () => {
  const at = (m: number) => `2026-12-15T10:0${m}:00.000Z`;

  it('has nothing to say without a check-in, with a useless one, or with no goal', () => {
    expect(goalMark([])).toBeNull();
    expect(goalMark([event('checkpoint_opened', at(1), { answered: 2 })])).toBeNull();
    expect(goalMark([event('checkpoint_opened', at(1), { answered: 0 }), event('checkpoint_goal', at(2), { goal: 'fillers' })])).toBeNull();
    expect(goalMark([event('checkpoint_opened', at(1), { answered: 'x' }), event('checkpoint_goal', at(2), { goal: 'fillers' })])).toBeNull();
    expect(goalMark([event('checkpoint_opened', at(1), { answered: 1 }), event('checkpoint_goal', at(2), { goal: 'made-up' })])).toBeNull();
    expect(goalMark([event('checkpoint_goal', at(1), { goal: 'fillers' }), event('checkpoint_opened', at(2), { answered: 1 })])).toBeNull();
  });

  it('splits at the first check-in where a goal was picked, and keeps the last pick there', () => {
    expect(goalMark([
      event('checkpoint_opened', at(1), { answered: 1 }),
      event('checkpoint_opened', at(3), { answered: 3 }),
      event('checkpoint_goal', at(4), { goal: 'fillers' }),
      event('checkpoint_goal', at(5), { goal: 'shorter' }),
      event('checkpoint_opened', at(6), { answered: 4 }),
      event('checkpoint_goal', at(7), { goal: 'start' }),
    ])).toEqual({ splitAt: 3, goal: 'shorter' });
  });
});
