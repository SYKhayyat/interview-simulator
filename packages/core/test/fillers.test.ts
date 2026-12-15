import { describe, expect, it } from 'vitest';
import { FILLER_KINDS, fillerFor, fillerForLongWait, FILLER_TEXT } from '../src/fillers.ts';

describe('fillerFor', () => {
  it('never says the same word twice in a row', () => {
    const said = Array.from({ length: 40 }, (_, n) => fillerFor(n)).filter((k): k is NonNullable<typeof k> => k !== null);
    for (let i = 1; i < said.length; i++) expect(said[i]).not.toBe(said[i - 1]);
  });

  it('says nothing on every fourth answer, so it is not a tic', () => {
    expect([0, 1, 2, 3, 4, 5, 6, 7].map((n) => fillerFor(n))).toEqual([
      'mm-hmm', 'hmm', 'mm-hmm', null, 'hmm', 'mm-hmm', 'hmm', null,
    ]);
  });

  it('has a recorded phrase for everything it can return', () => {
    for (const kind of FILLER_KINDS) expect(FILLER_TEXT[kind].length).toBeGreaterThan(2);
    expect([...FILLER_KINDS]).toEqual(['mm-hmm', 'hmm']);
  });

  it('does not repeat itself when the wait runs on', () => {
    for (const kind of [...FILLER_KINDS, null]) expect(fillerForLongWait(kind)).not.toBe(kind);
  });
});
