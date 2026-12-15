import { describe, expect, it } from 'vitest';
import { FILLER_KINDS, fillerFor, FILLER_TEXT, FILLER_ALL } from '../src/fillers.ts';

describe('fillerFor', () => {
  it('never says the same word twice in a row', () => {
    const said = Array.from({ length: 40 }, (_, n) => fillerFor(n)).filter((k): k is NonNullable<typeof k> => k !== null);
    for (let i = 1; i < said.length; i++) expect(said[i]).not.toBe(said[i - 1]);
  });

  it('says nothing on every fourth answer, so it is not a tic', () => {
    expect([0, 1, 2, 3, 4, 5, 6, 7].map((n) => fillerFor(n))).toEqual([
      'mm-hmm', 'okay', 'right', null, 'yeah', 'mm-hmm', 'okay', null,
    ]);
  });

  it('has a recorded phrase for everything it can return', () => {
    for (const kind of FILLER_ALL) expect(FILLER_TEXT[kind].length).toBeGreaterThan(2);
    expect([...FILLER_KINDS]).toEqual(['mm-hmm', 'okay', 'right', 'sure', 'yeah']);
  });
});
