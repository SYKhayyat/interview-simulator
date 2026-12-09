import { describe, expect, it } from 'vitest';
import { dayBounds, findFillers, measureAnswer, quoteAppearsIn, timingFromWords, type Answer } from '../src/index.ts';

const count = (t: string) => findFillers(t, []).length;

describe('fillers', () => {
  it('counts um/uh and multi-word fillers', () => {
    expect(count('Um, so I, uh, basically you know fixed it.')).toBe(4);
  });
  it('tells filler "like" from verb and comparison "like"', () => {
    expect(count('I like Python.')).toBe(0);
    expect(count('It felt like a race.')).toBe(0);
    expect(count('We were, like, stuck.')).toBe(1);
    expect(count('Like, it was hard.')).toBe(1);
    expect(count('I would like to lead.')).toBe(0);
  });
  it('does not count "do you know" or "I mean that"', () => {
    expect(count('Do you know the answer?')).toBe(0);
    expect(count('I mean that literally.')).toBe(0);
  });
});

describe('measures', () => {
  const answer = (transcript: string, words: Answer['words'], ms: number): Answer => ({
    transcript, words, audioKey: null, audioMime: null, timeToStartMs: words[0]?.startMs ?? null,
    answerLengthMs: ms, durationMs: ms, submittedAt: '', timedOut: false,
  });
  it('flags a short answer with many fillers per minute', () => {
    const t = 'um uh um uh um uh I did it';
    const m = measureAnswer(answer(t, [], 20_000), { flagged: false, quote: null, reason: null });
    expect(m.fillerCount).toBe(6);
    expect(m.fillerPerMinute).toBeCloseTo(18);
    expect(m.flags.fillers).toBe(true);
    expect(m.flags.tooShort).toBe(true);
    expect(m.flags.tooLong).toBe(false);
  });
  it('time to start is the first word; length runs to the end of the recording', () => {
    const t = timingFromWords([{ text: 'So', startMs: 4000, endMs: 4200 }, { text: 'yes', startMs: 4300, endMs: 4600 }], 64_000);
    expect(t.timeToStartMs).toBe(4000);
    expect(t.answerLengthMs).toBe(60_000);
  });
  it('quotes match despite case and punctuation', () => {
    expect(quoteAppearsIn('we shipped it two days late', 'And, We shipped it — two days late!')).toBe(true);
    expect(quoteAppearsIn('we shipped it on time', 'We shipped it two days late.')).toBe(false);
  });
});

describe('dayBounds', () => {
  it('uses New York midnight, also across DST', () => {
    const { start, next } = dayBounds(new Date('2026-03-08T15:00:00Z'), 'America/New_York');
    expect(start.toISOString()).toBe('2026-03-08T05:00:00.000Z');
    expect(next.toISOString()).toBe('2026-03-09T04:00:00.000Z');
  });
  it('00:30 New York belongs to that day', () => {
    const { start } = dayBounds(new Date('2026-12-10T05:30:00Z'), 'America/New_York');
    expect(start.toISOString()).toBe('2026-12-10T05:00:00.000Z');
  });
});
