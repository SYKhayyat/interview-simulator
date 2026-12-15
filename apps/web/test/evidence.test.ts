// The evidence in front of a claim: the number it rests on, and only a quote
// the candidate really said.
import { describe, expect, it } from 'vitest';
import type { Measures } from '@isim/core';
import { evidenceNumbers, verifiedQuotes } from '../src/screens/report/evidence.tsx';

const TRANSCRIPT = 'So last spring our team missed a deadline on the Robotics app. I set up daily check-ins and split the backlog.';

const measures = (o: Partial<Measures> = {}): Measures => ({
  fillerCount: 0, fillerPerMinute: 0, fillers: [], answerLengthMs: 72_000, timeToStartMs: 3_000,
  rambling: { flagged: false, quote: null, reason: null }, wordsPerMinute: 148, pauses: [], repeats: [],
  flags: { fillers: false, tooShort: false, tooLong: false, slowStart: false, rambling: false },
  ...o,
});

const flat = (m: Measures) => m.flags;

describe('evidence numbers', () => {
  it('shows the measured figures and marks the flagged ones', () => {
    const rows = evidenceNumbers(measures({
      fillerCount: 4, fillerPerMinute: 3.3, wordCount: 180,
      pauses: [{ ms: 4_400, after: 'and then' }],
      flags: { ...flat(measures()), fillers: true, longPause: true },
    }), true);
    const by = new Map(rows.map((r) => [r.label, r]));
    expect(by.get('Answer length')!.value).toBe('1:12');
    expect(by.get('Answer length')!.sub).toBe('180 words');
    // The same formatter the "Time to start" tile uses, so the two never disagree.
    expect(by.get('Time to start')!.value).toBe('3.0 s');
    expect(by.get('Filler words')!.flagged).toBe(true);
    expect(by.get('Longest pause')!.value).toBe('4 s');
    expect(by.get('Longest pause')!.sub).toBe('after “and then”');
    expect(by.get('Pace')!.value).toBe('148 wpm');
  });

  it('leaves out what an older report never measured, rather than showing a dash', () => {
    const old = measures({ wordsPerMinute: undefined, pauses: undefined, repeats: undefined, wordCount: undefined });
    const labels = evidenceNumbers(old, true).map((r) => r.label);
    expect(labels).toEqual(['Answer length', 'Time to start']);
    for (const r of evidenceNumbers(old, true)) expect(r.value).not.toMatch(/—|undefined|null/);
  });

  it('does not count fillers the transcriber removed', () => {
    const m = measures({ fillerCount: 9, fillerPerMinute: 6, flags: { ...flat(measures()), fillers: true } });
    expect(evidenceNumbers(m, false).some((r) => r.label === 'Filler words')).toBe(false);
  });
});

describe('evidence quotes', () => {
  it('keeps a quote that is word for word in the transcript', () => {
    expect(verifiedQuotes(['I set up daily check-ins'], TRANSCRIPT)).toEqual(['I set up daily check-ins']);
  });

  it('drops one that is not, so no invented words are shown as the candidate\'s', () => {
    expect(verifiedQuotes(['I single-handedly saved the project'], TRANSCRIPT)).toEqual([]);
  });
});
