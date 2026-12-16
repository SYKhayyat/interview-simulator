import { describe, expect, it } from 'vitest';
import { FILLER_KINDS, fillerFor, FILLER_TEXT } from '../src/fillers.ts';

describe('fillerFor', () => {
  it('never says the same word twice in a row', () => {
    expect([0, 1, 2, 3].map(fillerFor)).toEqual(['mm-hmm', 'hmm', 'mm-hmm', 'hmm']);
  });

  it('has a recorded phrase for everything it can return', () => {
    for (const kind of FILLER_KINDS) expect(FILLER_TEXT[kind].length).toBeGreaterThan(2);
  });
});
