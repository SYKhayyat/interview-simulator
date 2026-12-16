// A mid-interview check-in reads the answers so far, so the analyzer has to be
// told that, in both prompts: a verdict written as if the interview were over
// would blame the candidate for questions it has not asked yet.
import { expect, it } from 'vitest';
import { analyzerSystem, analyzerUser } from '../src/prompts.ts';
import type { Packet } from '../src/types.ts';

const packet = (partial = false): Packet => ({
  version: 'packet-v4', targetRole: 'Backend intern', mode: 'practice', questions: 5,
  ...(partial ? { partial: true as const } : {}),
  answers: [{
    id: 'A1', turnId: 't1', kind: 'question', mainQuestion: 1, questionType: 'behavioral', theme: 'teamwork',
    question: 'Tell me about a time you worked in a team.', transcript: 'We shipped it two days late.', timedOut: false,
    timing: { timeToStartMs: 900, answerLengthMs: 60_000, durationMs: 61_000 },
    measured: { fillerCount: 0, fillersPerMinute: 0, fillers: [], wordsPerMinute: 140, pauses: [], repeats: [], flags: [] },
    prosody: null, audio: false,
  }],
});

it('tells the analyzer it is part-way through, and nothing of the sort otherwise', () => {
  expect(analyzerSystem(false, false, true)).toContain('partway through a practice interview');
  expect(analyzerSystem(false, false, true)).toContain('Never mention the questions not yet asked');
  expect(analyzerSystem(false, false)).not.toContain('partway through');
  expect(analyzerSystem(false, false)).not.toContain('questions not yet asked');
});

it('marks the packet in the reply instructions too', () => {
  expect(analyzerUser(packet(true))).toContain('This is a check-in, partway through the interview');
  expect(analyzerUser(packet(false))).not.toContain('check-in');
  // The packet itself carries the marker, so an analyzer reading only the JSON is told as well.
  expect(analyzerUser(packet(true))).toContain('"partial": true');
});
