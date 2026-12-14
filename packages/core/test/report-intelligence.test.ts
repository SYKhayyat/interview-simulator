import { describe, expect, it } from 'vitest';
import { aggregate } from '../src/aggregate.ts';
import { boardQuality } from '../src/evals.ts';
import { withFallback } from '../src/fallback.ts';
import { deliverySignals, interviewDelivery } from '../src/delivery.ts';
import type { AnswerFeedback, Measures, ProsodySummary } from '../src/types.ts';
import { rewriteDelta } from '../src/rewrite.ts';
import { meanStar, normalizeStar, starFromRules } from '../src/star.ts';
import { verdictBand } from '../src/verdict.ts';

const measures = (o: Partial<Measures> = {}): Measures => ({
  fillerCount: 0, fillerPerMinute: 0, fillers: [], answerLengthMs: 60_000, timeToStartMs: 1_000,
  rambling: { flagged: false, quote: null, reason: null }, wordsPerMinute: 140, pauses: [], repeats: [],
  flags: { fillers: false, tooShort: false, tooLong: false, slowStart: false, rambling: false },
  ...o,
});
const fb = (o: Partial<AnswerFeedback> = {}): AnswerFeedback => ({ turnId: 't', note: 'n', quotes: ['q'], measures: measures(), ...o });
const prosody = (pitchRange: number | null): ProsodySummary => ({ medianHz: 120, pitchRange, phrases: [] });

describe('rewriteDelta', () => {
  it('flags a we→I switch and an added number', () => {
    const d = rewriteDelta('We built it and it went well.', 'I built it and shipped two weeks early, cutting load 30%.');
    expect(d.switchesToI).toBe(true);
    expect(d.weCount).toBe(1);
    expect(d.iCount).toBe(0);
    expect(d.addsNumber).toBe(true);
  });
  it('flags a bracketed placeholder', () => {
    expect(rewriteDelta('I did it.', 'I did it and the team grew by [how many].').addsPlaceholder).toBe(true);
  });
});

describe('STAR scoring', () => {
  it('scores a full STAR answer high', () => {
    const s = starFromRules('Last spring I had to fix our Robotics app. I set up daily check-ins and I rewrote the backlog. We shipped two days later and the client renewed for 20,000 dollars.');
    expect(s.situation).toBeGreaterThan(1);
    expect(s.task).toBeGreaterThan(1);
    expect(s.result).toBeGreaterThanOrEqual(2);
    expect(s.missing).not.toContain('result');
  });
  it('marks task and result missing in a vague we-answer', () => {
    const s = starFromRules('We did some stuff and it was fine.');
    expect(s.task).toBe(0);
    expect(s.result).toBe(0);
    expect(s.missing).toEqual(expect.arrayContaining(['task', 'result']));
  });
  it('clamps a model reply to 0–3 and lists missing parts', () => {
    const s = normalizeStar({ situation: 5, task: 0, action: 2, result: 3 });
    expect(s).not.toBeNull();
    expect(s!.situation).toBe(3);
    expect(s!.missing).toEqual(['task']);
  });
  it('meanStar averages element by element', () => {
    const m = meanStar([normalizeStar({ situation: 3, task: 2, action: 3, result: 1 }), normalizeStar({ situation: 1, task: 2, action: 1, result: 3 })]);
    expect(m!.situation).toBe(2);
    expect(m!.result).toBe(2);
  });
});

describe('delivery signals', () => {
  it('reads high fillers + pauses as a little nervous', () => {
    const s = deliverySignals(measures({ fillerCount: 6, fillerPerMinute: 6, pauses: [{ ms: 2000, after: 'so' }, { ms: 2000, after: 'and' }, { ms: 2000, after: 'then' }] }), prosody(4));
    expect(s.some((x) => x.kind === 'nervous')).toBe(true);
    expect(s.find((x) => x.kind === 'nervous')!.label).not.toMatch(/may|might|perhaps/i);
  });
  it('leaves pace to its own measure instead of a rushed signal', () => {
    expect(deliverySignals(measures({ wordsPerMinute: 200 }), prosody(4)).some((x) => x.kind === 'rushed')).toBe(false);
  });
  it('reads low pitch movement as flat', () => {
    expect(deliverySignals(measures({ wordsPerMinute: 140 }), prosody(1.5)).some((x) => x.kind === 'flat')).toBe(true);
  });
  it('calls a clean answer settled', () => {
    const s = deliverySignals(measures({ wordsPerMinute: 140, fillerPerMinute: 1 }), prosody(4.5));
    expect(s).toHaveLength(1);
    expect(s[0]!.kind).toBe('steady');
  });
  it('summarises the dominant interview signal', () => {
    const nervous = deliverySignals(measures({ fillerCount: 6, fillerPerMinute: 6, pauses: [{ ms: 2000, after: 'a' }, { ms: 2000, after: 'b' }, { ms: 2000, after: 'c' }] }), prosody(4));
    expect(interviewDelivery([{ signals: nervous }, { signals: nervous }])[0]!.kind).toBe('nervous');
  });
});

describe('aggregate', () => {
  it('takes medians and totals across answers', () => {
    const a = aggregate([
      fb({ measures: measures({ answerLengthMs: 40_000 }) }),
      fb({ measures: measures({ answerLengthMs: 80_000, fillerCount: 4, wordsPerMinute: 180, flags: { fillers: true, tooLong: false, tooShort: false, slowStart: false, rambling: false } }) }),
    ]);
    expect(a.answers).toBe(2);
    expect(a.medianAnswerLengthMs).toBe(60_000);
    expect(a.fillerCount).toBe(4);
    expect(a.flagged.fillers).toBe(1);
  });
});

describe('provider fallback', () => {
  it('moves to the next provider when the first is overloaded', async () => {
    const busy = { provider: 'a', model: 'm', async complete() { const e = new Error('busy') as Error & { status: number }; e.status = 503; throw e; } };
    const ok = { provider: 'b', model: 'm', async complete() { return { text: 'hi' }; } };
    const chain = withFallback(busy as never, [ok as never]);
    expect((await chain.complete({} as never)).text).toBe('hi');
  });
  it('does not hide a non-transient error', async () => {
    const bad = { provider: 'a', model: 'm', async complete() { throw new Error('bad request'); } };
    const ok = { provider: 'b', model: 'm', async complete() { return { text: 'hi' }; } };
    await expect(withFallback(bad as never, [ok as never]).complete({} as never)).rejects.toThrow('bad request');
  });
});

describe('eval board quality', () => {
  it('measures judge/human agreement and quote grounding', () => {
    const board = {
      interviews: [], setup: {},
      runs: [
        { analyzer: 'a', judge: { score: 4 }, review: { overall: 3 }, report: { answers: [{ turnId: 't', quotes: ['the result was good'] }] }, packet: { answers: [{ turnId: 't', transcript: 'so the result was good overall' }] } },
        { analyzer: 'a', judge: { score: 2 }, review: { overall: 5 }, report: null, packet: null },
      ],
    } as unknown as Parameters<typeof boardQuality>[0];
    const q = boardQuality(board);
    expect(q.runs).toBe(2);
    expect(q.agreementPct).toBe(50); // 4 vs 3 agree within 1; 2 vs 5 do not
    expect(q.groundingPct).toBe(100);
  });
});

describe('verdict band', () => {
  it('is Strong for high-scoring complete answers', () => {
    const answers = [4, 5, 4].map((score) => fb({ score, star: { situation: 3, task: 3, action: 3, result: 3, missing: [] } }));
    expect(verdictBand(answers).band.label).toBe('Strong');
    expect(verdictBand(answers).confidence.level).toBe('medium');
  });
  it('is Promising when content is strong but results are missing', () => {
    const answers = [4, 4, 4].map((score) => fb({ score, star: { situation: 2, task: 2, action: 2, result: 0, missing: ['result'] } }));
    expect(verdictBand(answers).band.label).toBe('Promising');
  });
  it('is a low-confidence read with one answer', () => {
    expect(verdictBand([fb({ score: 3 })]).confidence.level).toBe('low');
  });
});
