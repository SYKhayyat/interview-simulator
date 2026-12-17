import { describe, expect, it } from 'vitest';
import { markedTokens, wordAtMs } from '../src/lib/marked-transcript.ts';
import type { Measures, Word } from '@isim/core';

const word = (text: string, startMs: number, endMs: number): Word => ({ text, startMs, endMs });

const measures = (over: Partial<Measures> = {}): Measures => ({
  fillerCount: 1, fillerPerMinute: 2, fillers: [{ phrase: 'um', offset: 9, startMs: 1000, endMs: 1200 }],
  answerLengthMs: 10_000, timeToStartMs: 500,
  rambling: { flagged: false, quote: null, reason: null },
  flags: { fillers: true, tooShort: false, tooLong: false, slowStart: false, rambling: false },
  ...over,
});

describe('markedTokens', () => {
  it('times each word and writes a long silence in place', () => {
    const words = [word('I', 100, 300), word('led', 400, 700), word('the', 5000, 5100), word('move', 5200, 5500)];
    const tokens = markedTokens('I led the move.', words);
    expect(tokens.filter((t) => t.word).map((t) => t.text)).toEqual(['I', 'led', 'the', 'move.']);
    expect(tokens[0]!.startMs).toBe(100);
    expect(tokens[2]!.endMs).toBe(700);
    // 4.3 s of silence between "led" (token 2) and "the".
    expect(tokens[2]!.silenceAfterMs).toBe(4300);
    expect(tokens.find((t) => t.text === 'the')!.startMs).toBe(5000);
  });

  it('keeps the plain transcript when there are no word timings', () => {
    const tokens = markedTokens('Just words here.', []);
    expect(tokens.map((t) => t.text).join('')).toBe('Just words here.');
    expect(tokens.every((t) => t.startMs === null)).toBe(true);
    expect(tokens.every((t) => t.silenceAfterMs === null)).toBe(true);
  });

  it('marks fillers, verified quotes and the rambling stretch, but not unverified quotes', () => {
    const transcript = 'Um, I led the team and we shipped early.';
    const m = measures({
      fillers: [{ phrase: 'um', offset: 0, startMs: null, endMs: null }],
      rambling: { flagged: true, quote: 'we shipped early', reason: null },
    });
    const tokens = markedTokens(transcript, [], m, ['led the team', 'not in the transcript at all']);
    expect(tokens.find((t) => t.text === 'Um,')!.filler).toBe(true);
    expect(tokens.find((t) => t.text === 'led')!.quote).toBe(true);
    expect(tokens.find((t) => t.text === 'team')!.quote).toBe(true);
    expect(tokens.find((t) => t.text === 'shipped')!.ramble).toBe(true);
    expect(tokens.find((t) => t.text === 'and')!.ramble).toBe(false);
  });

  it('lights up the word being spoken', () => {
    const words = [word('I', 100, 300), word('led', 400, 700)];
    const tokens = markedTokens('I led.', words);
    expect(wordAtMs(tokens, 50)).toBe(null);
    expect(wordAtMs(tokens, 200)!.text).toBe('I');
    expect(wordAtMs(tokens, 600)!.text).toBe('led.');
  });
});
