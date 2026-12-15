import { describe, expect, it } from 'vitest';
import { attemptMeasures, compareAttempts, directionWord, type AttemptMeasures, type DrillAttempt } from '../src/drill.ts';
import type { AnswerFeedback, Measures } from '../src/types.ts';

const measures = (partial: Partial<Measures> = {}): Measures => ({
  fillerCount: 0, fillerPerMinute: null, fillers: [], answerLengthMs: null, timeToStartMs: null,
  rambling: { flagged: false, quote: null, reason: null }, flags: { fillers: false, tooShort: false, tooLong: false, slowStart: false, rambling: false },
  ...partial,
});

const attempt = (id: string, m: Partial<AttemptMeasures> | null): DrillAttempt => ({
  interviewId: id, startedAt: `2026-01-0${id.slice(-1)}T10:00:00.000Z`,
  measures: m === null ? null : { fillerPerMinute: null, answerLengthMs: null, wordsPerMinute: null, timeToStartMs: null, starParts: null, score: null, ...m },
});

describe('attemptMeasures', () => {
  it('reads the stored measures and keeps a missing number missing, never 0', () => {
    expect(attemptMeasures(null)).toBeNull();
    expect(attemptMeasures({ turnId: 't', note: 'n', quotes: [], measures: measures() })).toEqual({
      fillerPerMinute: null, answerLengthMs: null, wordsPerMinute: null, timeToStartMs: null, starParts: null, score: null,
    });
    const fb = {
      turnId: 't', note: 'n', quotes: [], score: 4,
      measures: measures({ fillerPerMinute: 6.5, answerLengthMs: 90_000, timeToStartMs: 800 }),
      star: { situation: 3, task: 2, action: 1, result: 0, missing: ['action', 'result'] },
    } as AnswerFeedback;
    expect(attemptMeasures(fb)).toEqual({ fillerPerMinute: 6.5, answerLengthMs: 90_000, wordsPerMinute: null, timeToStartMs: 800, starParts: 2, score: 4 });
  });
});

describe('compareAttempts', () => {
  it('needs two attempts: one attempt has no comparison at all', () => {
    expect(compareAttempts([])).toEqual({ rows: [], between: null });
    expect(compareAttempts([attempt('a1', { score: 3 })]).rows).toEqual([]);
  });

  it('compares the last attempt with the one before it, and says which way each measure went', () => {
    const { rows, between } = compareAttempts([
      attempt('a1', { fillerPerMinute: 8, answerLengthMs: 60_000, wordsPerMinute: 150, timeToStartMs: 2000, starParts: 1, score: 2 }),
      attempt('a2', { fillerPerMinute: 4, answerLengthMs: 90_000, wordsPerMinute: 110, timeToStartMs: 1000, starParts: 3, score: 4 }),
    ]);
    expect(between).toEqual({ previous: 1, latest: 2 });
    const byKey = new Map(rows.map((r) => [r.key, r]));
    // Fewer fillers, a quicker start, more STAR parts and a higher score are better.
    expect(byKey.get('fillerPerMinute')).toMatchObject({ previous: 8, latest: 4, change: -4, direction: 'better' });
    expect(byKey.get('timeToStartMs')).toMatchObject({ change: -1000, direction: 'better' });
    expect(byKey.get('starParts')).toMatchObject({ change: 2, direction: 'better' });
    expect(byKey.get('score')).toMatchObject({ change: 2, direction: 'better' });
    // A longer answer and a slower pace changed, but neither is an improvement or a fault.
    expect(byKey.get('answerLengthMs')).toMatchObject({ change: 30_000, direction: 'neither' });
    expect(byKey.get('wordsPerMinute')).toMatchObject({ change: -40, direction: 'neither' });
  });

  it('calls a measure worse when it moved the wrong way, and says a missing number was not measured', () => {
    const { rows } = compareAttempts([
      attempt('a1', { fillerPerMinute: 3, score: 4, answerLengthMs: 50_000 }),
      attempt('a2', { fillerPerMinute: 9, score: 2 }),
    ]);
    const byKey = new Map(rows.map((r) => [r.key, r]));
    expect(byKey.get('fillerPerMinute')).toMatchObject({ change: 6, direction: 'worse' });
    expect(byKey.get('score')).toMatchObject({ change: -2, direction: 'worse' });
    // Unmeasured on the second attempt: no change and no verdict, not zero.
    expect(byKey.get('answerLengthMs')).toMatchObject({ previous: 50_000, latest: null, change: null, direction: null });
    expect(directionWord(byKey.get('answerLengthMs')!.direction)).toBe('not measured');
  });

  it('treats a change inside the measure tolerance as no change', () => {
    const { rows } = compareAttempts([
      attempt('a1', { fillerPerMinute: 4, timeToStartMs: 1000, score: 3 }),
      attempt('a2', { fillerPerMinute: 4.05, timeToStartMs: 1100, score: 3 }),
    ]);
    for (const row of rows.filter((r) => r.change !== null)) expect(row.direction).toBe('same');
    expect(rows.filter((r) => r.change === null).every((r) => r.direction === null)).toBe(true);
    expect(directionWord('same')).toBe('about the same');
    expect(directionWord('neither')).toBe('changed');
  });

  it('skips an attempt that was never measured, so quitting one does not hide the numbers before it', () => {
    const { rows, between } = compareAttempts([attempt('a1', { score: 2 }), attempt('a2', null), attempt('a3', { score: 4 })]);
    expect(between).toEqual({ previous: 1, latest: 3 });
    expect(rows.find((r) => r.key === 'score')).toMatchObject({ previous: 2, latest: 4, direction: 'better' });
    // None before it was measured: the attempt just before, shown as not measured.
    expect(compareAttempts([attempt('a1', null), attempt('a2', null), attempt('a3', { score: 4 })]).between).toEqual({ previous: 2, latest: 3 });
  });

  it('compares the attempt it is asked about, not always the newest', () => {
    const list = [attempt('a1', { score: 2 }), attempt('a2', { score: 3 }), attempt('a3', { score: 5 })];
    expect(compareAttempts(list, 1).between).toEqual({ previous: 1, latest: 2 });
    expect(compareAttempts(list, 0)).toEqual({ rows: [], between: null });
  });

  it('an attempt with no report is not measured, and shows as such against a measured one', () => {
    const { rows } = compareAttempts([attempt('a1', { score: 3 }), attempt('a2', null)]);
    expect(rows.every((r) => r.change === null && r.direction === null && r.latest === null)).toBe(true);
    expect(rows.find((r) => r.key === 'score')).toMatchObject({ previous: 3, latest: null });
  });
});
