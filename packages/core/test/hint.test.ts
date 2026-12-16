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
  const line = (text: string) => hintFor(rulesDecide(text), turn);
  const codes = (text: string) => new Map(rulesDecide(text).map((r) => [r.id, r]));

  it('never claims to know whether the question was answered, how it ended, or whether it had an example', () => {
    const got = codes('I cut the build time by 40 percent, so the team shipped on time.');
    for (const id of ['answered', 'outcome', 'specific']) expect(got.has(id)).toBe(false);
  });

  // Each of these once got a line that was not true of it.
  it('says nothing about a good answer to "why this role?"', () => {
    expect(line('I have spent the last few years on the support side of a payments company, and the part I kept coming back to was working out why something broke. '
      + 'This role is that work all day. Your team also writes up what it learns in public, and I would like to be somewhere that does that.')).toBeNull();
  });

  it('does not say a story with an ending had none', () => {
    expect(line('A client was about to leave us because every invoice was late. I sat with their accounts person for an afternoon and went through the whole chain with them. '
      + 'It turned out our approvals were waiting on somebody who had left. I moved the approvals to their manager and told the client the same day. They renewed the contract that spring.')).toBeNull();
  });

  it('does not praise an ending that was not there', () => {
    expect(line('No one on the project really agreed about what to build, and I tried to get everyone into a room to talk about it. '
      + 'I wrote a few notes and sent them around for comments. After that people went back to their own work, and honestly nothing much came of it.')).toBeNull();
  });

  it('calls a "we" answer a team answer, but not one "we" in passing', () => {
    expect(codes('We did the work and we sent it over and we waited.').get('own_part')!.choice).toBe('team');
    expect(codes('The plan was late and we knew it.').has('own_part')).toBe(false);
    expect(codes('I rang them and we agreed a date.').get('own_part')!.choice).toBe('mixed');
  });

  it('notices sentences that keep starting the same way, and says only that', () => {
    const text = 'I think that planning matters. I think that people matter more. The rest is detail and it can wait until the team has met. '
      + 'I think that covers it, though there is always more to say about how a team gets on with its work.';
    expect(line(text)!.text).toContain('started the same way');
    expect(line(text.replace('I think that covers it', 'That covers it'))).toBeNull();
    // The model read the answer, so it may say more.
    expect(hintFor([yes('ramble', 0.9)], turn, 'some-model')!.text).toContain('wandered');
  });

  it('calls a short answer short', () => {
    expect(line('I fixed it and told them.')!.why).toBe('length=short');
  });

  it('only answers questions that were asked', () => {
    const known = new Set<string>(HINT_QUESTIONS.map((q) => q.id));
    for (const r of rulesDecide('I did it. We did it.')) expect(known.has(r.id)).toBe(true);
  });
});
