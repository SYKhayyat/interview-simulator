// The live cue counts what the words already say, and keeps quiet until there is
// something worth reading.
import { expect, it } from 'vitest';
import { cueText, liveCues } from '../src/lib/cues.ts';

it('counts filler words and words so far', () => {
  expect(liveCues('')).toBeNull();
  expect(liveCues('   ')).toBeNull();
  expect(liveCues('So, um, we shipped it')).toEqual({ fillers: 1, words: 5 });
});

it('counts every filler the report would count', () => {
  const cues = liveCues('Um, so, like, you know, we basically shipped it');
  expect(cues!.fillers).toBeGreaterThanOrEqual(3);
});

it('says nothing yet when there is nothing to say', () => {
  expect(cueText(null, 250)).toBe('');
});

it('names the fillers once there are some, and the length only past the mark', () => {
  expect(cueText({ fillers: 1, words: 20 }, 250)).toBe('at least 1 filler word');
  expect(cueText({ fillers: 4, words: 40 }, 250)).toBe('at least 4 filler words');
  expect(cueText({ fillers: 0, words: 300 }, 250)).toBe('300 words');
  expect(cueText({ fillers: 2, words: 300 }, 250)).toBe('at least 2 filler words · 300 words');
  expect(cueText({ fillers: 0, words: 30 }, 250)).toBe('');
});
