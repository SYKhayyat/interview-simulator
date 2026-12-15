// A pause before answering is coaching, not a fault (idea 8): the fix says a
// few seconds to think is fine, keeps the measured time visible, and never
// outranks a problem the app actually measured.
import { describe, expect, it } from 'vitest';
import { ruleFixes } from '../src/analyzers.ts';
import { analyzerSystem } from '../src/prompts.ts';
import type { Answer, Measures, Turn } from '../src/types.ts';

const answer = (transcript: string): Answer => ({
  transcript, words: [], audioKey: null, audioMime: null, timeToStartMs: null, answerLengthMs: 60_000,
  durationMs: 60_000, submittedAt: '2026-12-10T15:00:00Z', timedOut: false,
});

const turn = (id: string, index: number, transcript = 'I set up daily check-ins and we shipped two days later.'): Turn => ({
  id, interviewId: 'i1', index, kind: 'question', mainIndex: index, prompt: 'Tell me about a deadline.', askedAt: '2026-12-10T15:00:00Z', answer: answer(transcript),
});

const measures = (o: Partial<Measures> = {}): Measures => ({
  fillerCount: 0, fillerPerMinute: 0, fillers: [], answerLengthMs: 60_000, timeToStartMs: 1_000,
  rambling: { flagged: false, quote: null, reason: null }, wordsPerMinute: 140, pauses: [], repeats: [],
  flags: { fillers: false, tooShort: false, tooLong: false, slowStart: false, rambling: false },
  ...o,
});

const slowStart = (ms: number) => measures({ timeToStartMs: ms, flags: { fillers: false, tooShort: false, tooLong: false, slowStart: true, rambling: false } });

describe('slow start coaching', () => {
  it('says a pause to think is fine and keeps the measured time', () => {
    const turns = [turn('t1', 0)];
    const fixes = ruleFixes(turns, new Map([['t1', slowStart(24_000)]]));
    const fix = fixes.find((f) => /to start/.test(f.text));
    expect(fix).toBeDefined();
    expect(fix!.text).toContain('0:24');
    expect(fix!.text).toContain('A few seconds to think is fine');
    expect(fix!.text).toContain('Let me think for a moment');
  });

  it('ranks below fillers flagged in another answer', () => {
    const turns = [turn('t1', 0), turn('t2', 1)];
    const fillers = measures({
      fillerCount: 6, fillerPerMinute: 9,
      fillers: [{ phrase: 'um', offset: 0, startMs: 0, endMs: 200 }],
      flags: { fillers: true, tooShort: false, tooLong: false, slowStart: false, rambling: false },
    });
    const fixes = ruleFixes(turns, new Map([['t1', slowStart(30_000)], ['t2', fillers]]));
    expect(fixes[0]!.turnId).toBe('t2');
    expect(fixes[0]!.text).toContain('filler words');
  });

  it('ranks below a measured problem flagged in the same answer', () => {
    const withPause = measures({
      timeToStartMs: 30_000,
      pauses: [{ ms: 4_000, after: 'and then' }],
      flags: { fillers: false, tooShort: false, tooLong: false, slowStart: true, rambling: false, longPause: true },
    });
    const fixes = ruleFixes([turn('t1', 0)], new Map([['t1', withPause]]));
    expect(fixes[0]!.text).toContain('stopped for 4 s');
  });
});

it('tells the AI too, whose fixes come first in the report', () => {
  for (const listens of [false, true]) expect(analyzerSystem(listens)).toContain('A pause to think before answering is not a fault');
});
