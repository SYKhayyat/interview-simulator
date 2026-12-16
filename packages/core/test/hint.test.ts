// The hint between two answers: only our words, chosen by codes. The model never
// writes a line, so every case here is a sentence this file is responsible for.
import { describe, expect, it } from 'vitest';
import { HINT_QUESTIONS, hintFor, rulesDecide } from '../src/index.ts';
import type { DecideResult, Turn } from '../src/types.ts';

const turn: Turn = {
  id: 't1', interviewId: 'i1', index: 1, kind: 'question', mainIndex: 0,
  prompt: 'Tell me about a time you worked in a team.', askedAt: '2026-12-16T10:00:00.000Z',
  answer: {
    transcript: 'We shipped it two days late.', words: [], audioKey: null, audioMime: null,
    timeToStartMs: 900, answerLengthMs: 60_000, durationMs: 60_000, submittedAt: '2026-12-16T10:01:00.000Z', timedOut: false,
  },
};

const yes = (id: string, p: number): DecideResult => ({ id, kind: 'yes_no', probability: p });
const choice = (id: string, c: string): DecideResult => ({ id, kind: 'choice', choice: c });

describe('hintFor', () => {
  it('says nothing when every reading came back fine', () => {
    const hint = hintFor([yes('answered', 0.9), yes('outcome', 0.9), yes('specific', 0.9), choice('own_part', 'mixed'), yes('ramble', 0.1), choice('length', 'right')], turn);
    expect(hint).toBeNull();
  });

  it('names the studying answer as a drift first', () => {
    const hint = hintFor([yes('answered', 0.1), yes('outcome', 0.1), yes('specific', 0.1), choice('own_part', 'team'), yes('ramble', 0.9), choice('length', 'long')], turn)!;
    expect(hint.why).toBe('answered=false');
    expect(hint.text).toContain('drifted from the question');
    // Every reading is kept, so a trace can say why the other lines were not chosen.
    expect(hint.codes.outcome).toBe(false);
    expect(hint.codes.length).toBe('long');
  });

  it('follows the order: outcome, then specificity, then wandering, then "we", then length', () => {
    const run = (r: DecideResult[]) => hintFor(r, turn)?.why ?? null;
    expect(run([yes('answered', 0.9), yes('outcome', 0.1), yes('specific', 0.1), yes('ramble', 0.9), choice('own_part', 'team'), choice('length', 'long')])).toBe('outcome=false');
    expect(run([yes('answered', 0.9), yes('outcome', 0.9), yes('specific', 0.1), yes('ramble', 0.9), choice('own_part', 'team'), choice('length', 'long')])).toBe('specific=false');
    expect(run([yes('answered', 0.9), yes('outcome', 0.9), yes('specific', 0.9), yes('ramble', 0.9), choice('own_part', 'team'), choice('length', 'long')])).toBe('ramble=true');
    expect(run([yes('answered', 0.9), yes('outcome', 0.9), yes('specific', 0.9), yes('ramble', 0.1), choice('own_part', 'team'), choice('length', 'long')])).toBe('own_part=team');
    expect(run([yes('answered', 0.9), yes('outcome', 0.9), yes('specific', 0.9), yes('ramble', 0.1), choice('own_part', 'own'), choice('length', 'long')])).toBe('length=long');
  });

  it('treats an unsure probability as no reading at all', () => {
    // 0.5 on "answered" must not be read as a drift.
    expect(hintFor([yes('answered', 0.5), yes('outcome', 0.9)], turn)).toBeNull();
  });

  it('praises only the shape it can see: a result and their own part', () => {
    const hint = hintFor([yes('answered', 0.9), yes('outcome', 0.9), yes('specific', 0.9), choice('own_part', 'own'), yes('ramble', 0.1), choice('length', 'right')], turn)!;
    expect(hint.why).toBe('outcome=true;own_part=own');
    expect(hint.text).toContain('Keep that shape');
  });
});

describe('rulesDecide (offline)', () => {
  it('reads a result from a number or an outcome word, and never claims to know the question was answered', () => {
    const codes = new Map(rulesDecide(turn, 'I cut the build time by 40 percent, so the team shipped on time.').map((r) => [r.id, r]));
    expect(codes.get('outcome')!.probability).toBeGreaterThan(0.7);
    expect(codes.get('specific')!.probability).toBeGreaterThan(0.7);
    expect(codes.get('answered')!.probability).toBeGreaterThan(0.7);
  });

  it('calls a "we" answer a team answer and a short one short', () => {
    const codes = new Map(rulesDecide(turn, 'We did the work and we sent it over and we waited.').map((r) => [r.id, r]));
    expect(codes.get('own_part')!.choice).toBe('team');
    expect(codes.get('length')!.choice).toBe('short');
  });

  it('answers every question it was given', () => {
    const ids = rulesDecide(turn, 'Anything at all.').map((r) => r.id);
    expect(new Set(ids)).toEqual(new Set(HINT_QUESTIONS.map((q) => q.id)));
  });
});
