import { describe, expect, it } from 'vitest';
import type { Measures, Word } from '@isim/core';
import { coachingMs, markersOf, momentOf, startPoint, watchPath } from '../src/lib/playback.ts';

const words: Word[] = [
  { text: 'So,', startMs: 1000, endMs: 1200 },
  { text: 'um,', startMs: 1300, endMs: 1500 },
  { text: 'I', startMs: 4500, endMs: 4600 },
  { text: 'led', startMs: 4700, endMs: 4900 },
  { text: "Jordan's", startMs: 5000, endMs: 5300 },
  { text: 'team.', startMs: 5400, endMs: 5700 },
];
const m = { fillers: [{ phrase: 'um', startMs: 1300 }] } as unknown as Measures;

describe('markersOf', () => {
  it('puts fillers and long silences in the order they happen', () => {
    expect(markersOf(m, words, true)).toEqual([
      { ms: 1300, kind: 'filler', text: 'um' },
      { ms: 1500, kind: 'silence', text: '3.0 s' },
    ]);
  });
  it('leaves fillers out when the transcriber drops them', () => {
    expect(markersOf(m, words, false).map((x) => x.kind)).toEqual(['silence']);
  });
});

describe('coachingMs', () => {
  it('gives longer coaching longer, within limits', () => {
    expect(coachingMs('Short.')).toBe(5_000);
    expect(coachingMs('word '.repeat(30), undefined)).toBe(10_400);
    expect(coachingMs('word '.repeat(500))).toBe(25_000);
  });
});

describe('momentOf', () => {
  it('finds a quote whatever its punctuation and capitals', () => {
    expect(momentOf('i led Jordan’s team', words)).toBe(4500);
  });
  it('does not guess', () => {
    expect(momentOf('I led nobody', words)).toBeNull();
    expect(momentOf('…', words)).toBeNull();
  });
});

describe('startPoint', () => {
  it('reads back the address it makes', () => {
    const path = watchPath('i1', 't2', 4500.4);
    expect(startPoint(path.slice(path.indexOf('?')), ['t1', 't2'])).toEqual({ at: 1, ms: 4500 });
  });
  it('opens at the beginning for anything it does not know', () => {
    expect(startPoint('', ['t1'])).toEqual({ at: 0, ms: 0 });
    expect(startPoint('?answer=gone&t=900', ['t1'])).toEqual({ at: 0, ms: 0 });
    expect(startPoint('?answer=t1&t=abc', ['t1'])).toEqual({ at: 0, ms: 0 });
  });
});
