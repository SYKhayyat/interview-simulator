import { describe, expect, it } from 'vitest';
import { dayBounds, findFillers, findRepeats, measureAnswer, quoteAppearsIn, timingFromWords, type Answer } from '../src/index.ts';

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
    const m = measureAnswer(answer(t, [], 20_000), { flagged: false, quote: null, reason: null }, { minMs: 30_000, maxMs: null });
    expect(m.fillerCount).toBe(6);
    expect(m.fillerPerMinute).toBeCloseTo(18);
    expect(m.flags.fillers).toBe(true);
    expect(m.flags.tooShort).toBe(true);
    expect(m.flags.tooLong).toBe(false);
  });
  it('flags length only against what the question calls for', () => {
    const a = answer('I did it', [], 600_000);
    expect(measureAnswer(a).flags.tooLong).toBe(false);
    expect(measureAnswer(a, undefined, { minMs: 30_000, maxMs: null }).flags.tooLong).toBe(false);
    expect(measureAnswer(a, undefined, { minMs: null, maxMs: 120_000 }).flags.tooLong).toBe(true);
  });
  it('does not call a fast answer short when it said enough words', () => {
    const e = { minMs: null, maxMs: null, minWords: 40, maxWords: 200 };
    const t = Array.from({ length: 47 }, () => 'word').join(' ');
    expect(measureAnswer(answer(t, [], 14_200), undefined, e).flags.tooShort).toBe(false);
  });
  it('calls an answer under 15 s short when there is no word target', () => {
    expect(measureAnswer(answer('Yes', [], 3_000)).flags.tooShort).toBe(true);
    expect(measureAnswer(answer('Yes', [], 3_000), undefined, { minMs: null, maxMs: null, minWords: null, maxWords: 60 }).flags.tooShort).toBe(true);
    expect(measureAnswer(answer('Yes', [], 16_000)).flags.tooShort).toBe(false);
  });
  it('judges length in words when the analyzer gives words', () => {
    const say = (n: number) => Array.from({ length: n }, () => 'word').join(' ');
    const e = { minMs: null, maxMs: null, minWords: 150, maxWords: 450 };
    expect(measureAnswer(answer(say(100), [], 60_000), undefined, e).flags.tooShort).toBe(true);
    const fine = measureAnswer(answer(say(300), [], 130_000), undefined, e);
    expect(fine.flags.tooShort || fine.flags.tooLong).toBe(false);
    expect(fine.wordCount).toBe(300);
    // A long answer in time but within the words is not long.
    expect(measureAnswer(answer(say(440), [], 400_000), undefined, e).flags.tooLong).toBe(false);
    expect(measureAnswer(answer(say(500), [], 200_000), undefined, e).flags.tooLong).toBe(true);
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

describe('pace, pauses and repeats', () => {
  // 20 words, one every 400 ms (150 wpm), with a 6 s silence after the tenth.
  const words = Array.from({ length: 20 }, (_, i) => {
    const startMs = i * 400 + (i >= 10 ? 6000 : 0);
    return { text: `w${i}`, startMs, endMs: startMs + 400 };
  });
  const base = { transcript: 'x', words, timeToStartMs: 0, answerLengthMs: 60_000 };

  it('leaves long silences out of the pace and flags them', () => {
    const m = measureAnswer(base);
    expect(m.wordsPerMinute).toBe(150);
    expect(m.pauses).toEqual([{ ms: 6000, after: 'w6 w7 w8 w9' }]);
    expect(m.flags.longPause).toBe(true);
    expect(m.flags.tooFast).toBe(false);
    expect(m.flags.tooSlow).toBe(false);
  });
  it('says nothing about pace or pauses for a typed answer', () => {
    const m = measureAnswer({ ...base, words: [] });
    expect(m.wordsPerMinute).toBeNull();
    expect(m.pauses).toBeNull();
  });
  it('finds stumbles but not deliberate or cross-sentence doubles', () => {
    expect(findRepeats('I, I think we had we had a plan.')).toEqual(['i', 'we had']);
    expect(findRepeats('So that that that, and and and.')).toEqual(['that', 'that', 'and', 'and']);
    expect(findRepeats('It was very very hard. Hard to say, um, um, what I had had.')).toEqual([]);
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
