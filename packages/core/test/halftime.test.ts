// Half time: the answers either side of a check-in, and where the check-in was.
// The divider is the stop itself, so the comparison works whether or not the
// candidate wrote anything down at it.
import { describe, expect, it } from 'vitest';
import { checkInMark, halftimeOf, pausesPerAnswer } from '../src/index.ts';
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

describe('halftimeOf', () => {
  it('splits the answers at the check-in and measures each side', () => {
    // The whole-interview rate comes from the fillers over the talking time, not
    // from each answer's own rate: four answers of a minute each.
    const h = halftimeOf([
      answer('a1', { fillerCount: 10 }), answer('a2', { fillerCount: 8 }),
      answer('a3', { fillerCount: 2 }), answer('a4', { fillerCount: 1 }),
    ], 2)!;
    expect(h.splitAt).toBe(2);
    expect(h.before.answers).toBe(2);
    expect(h.after.answers).toBe(2);
    expect(h.before.fillerPerMinute).toBe(9);
    expect(h.after.fillerPerMinute).toBe(1.5);
    expect(h.note).toBeNull();
  });

  it('keeps the note when there is one, trimmed', () => {
    const h = halftimeOf([answer('a1'), answer('a2')], 1, '  land the result  ')!;
    expect(h.note).toBe('land the result');
  });

  it('counts silences per answer, so halves of different sizes compare', () => {
    const pause = { afterWordIndex: 1, ms: 2500 } as never;
    const h = halftimeOf([answer('a1', { pauses: [pause] }), answer('a2', { pauses: [pause] }), answer('a3', { pauses: [pause] }), answer('a4', { pauses: [pause] }), answer('a5', { pauses: [pause] })], 2)!;
    expect(h.after.pauses).toBeGreaterThan(h.before.pauses);
    expect(pausesPerAnswer(h.after)).toBe(pausesPerAnswer(h.before));
  });

  it('says whether the goal was met, against its own measure', () => {
    const long = { answerLengthMs: 120_000 };
    const met = halftimeOf([answer('a1', long), answer('a2')], 1, null, 'shorter')!;
    expect(met.goal).toEqual({ id: 'shorter', before: 120_000, after: 60_000, met: true });
    // Within a tenth is noise, not progress.
    expect(halftimeOf([answer('a1', { answerLengthMs: 62_000 }), answer('a2')], 1, null, 'shorter')!.goal!.met).toBe(false);
    // None before and none after is still none.
    expect(halftimeOf([answer('a1'), answer('a2')], 1, null, 'silences')!.goal!.met).toBe(true);
    // Not measured: nothing is claimed.
    expect(halftimeOf([answer('a1', { timeToStartMs: null }), answer('a2')], 1, null, 'start')!.goal!.met).toBeNull();
    expect(halftimeOf([answer('a1'), answer('a2')], 1)!.goal).toBeUndefined();
  });

  it('says nothing when a side would be empty', () => {
    const answers = [answer('a1'), answer('a2')];
    expect(halftimeOf(answers, 0)).toBeNull();
    expect(halftimeOf(answers, 2)).toBeNull();
    expect(halftimeOf(answers, 3)).toBeNull();
    expect(halftimeOf(answers, 1.5)).toBeNull();
    expect(halftimeOf([answer('a1')], 1)).toBeNull();
  });
});

describe('checkInMark', () => {
  it('reads where the first check-in was and what was written with it', () => {
    const mark = checkInMark([
      event('question_shown', '2026-12-16T10:00:00.000Z'),
      event('checkpoint_opened', '2026-12-16T10:05:00.000Z', { answered: 2 }),
      event('checkpoint_note', '2026-12-16T10:05:20.000Z', { text: 'slow down' }),
      event('checkpoint_opened', '2026-12-16T10:09:00.000Z', { answered: 3 }),
    ])!;
    expect(mark.splitAt).toBe(2);
    expect(mark.note).toBe('slow down');
  });

  it('has nothing to say without a check-in, or with a useless one', () => {
    expect(checkInMark([])).toBeNull();
    expect(checkInMark([event('checkpoint_opened', '2026-12-16T10:05:00.000Z', { answered: 0 })])).toBeNull();
    expect(checkInMark([event('checkpoint_opened', '2026-12-16T10:05:00.000Z', { answered: 'x' })])).toBeNull();
  });

  it('splits at the check-in where a goal was picked, and keeps the last pick', () => {
    const at = (m: number) => `2026-12-15T10:0${m}:00.000Z`;
    expect(checkInMark([
      event('checkpoint_opened', at(1), { answered: 1 }),
      event('checkpoint_opened', at(3), { answered: 3 }),
      event('checkpoint_goal', at(4), { goal: 'fillers' }),
      event('checkpoint_goal', at(5), { goal: 'shorter' }),
    ])).toEqual({ splitAt: 3, note: null, goal: 'shorter' });
    expect(checkInMark([event('checkpoint_opened', at(1), { answered: 1 }), event('checkpoint_goal', at(2), { goal: 'made-up' })])!.goal).toBeNull();
  });

  it('ignores a note written before the check-in', () => {
    const mark = checkInMark([
      event('checkpoint_note', '2026-12-16T10:01:00.000Z', { text: 'earlier' }),
      event('checkpoint_opened', '2026-12-16T10:05:00.000Z', { answered: 1 }),
    ])!;
    expect(mark.note).toBeNull();
  });
});
