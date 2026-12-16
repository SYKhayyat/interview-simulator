// The decision model's adapter, without a network: a fake fetch plays the part
// of OpenRouter. Nothing here may ever write a line a candidate reads, so every
// case checks codes only, and every failure falls back to the rules.
import { describe, expect, it } from 'vitest';
import { HINT_QUESTIONS, type DecideInput, type Turn } from '@isim/core';
import { buildDecider, OpenRouterDecider, parseDecisions, RuleDecider } from '../src/llm/decider.ts';

const turn: Turn = {
  id: 't1', interviewId: 'i1', index: 0, kind: 'question', mainIndex: 0,
  prompt: 'Tell me about a time you worked in a team.', askedAt: '2026-12-16T10:00:00.000Z', answer: null,
};

const input: DecideInput = { turn, transcript: 'We shipped it late.', questions: HINT_QUESTIONS };

/** A fetch that answers with the given chat-completions body. */
const fakeFetch = (content: string, status = 200) => (async () => new Response(JSON.stringify({ choices: [{ message: { content } }] }), { status })) as never;

describe('parseDecisions', () => {
  it('keeps the ids and shapes it asked for, and clamps a probability', () => {
    const got = parseDecisions({ answers: [
      { id: 'outcome', probability: 0.93 },
      { id: 'answered', probability: 7 },
      { id: 'own_part', choice: 'OWN' },
      { id: 'length', choice: 'enormous' },
      { id: 'nonsense', probability: 0.5 },
    ] });
    expect(got.find((r) => r.id === 'outcome')!.probability).toBe(0.93);
    expect(got.find((r) => r.id === 'answered')!.probability).toBe(0.99);
    expect(got.find((r) => r.id === 'own_part')!.choice).toBe('own');
    // An option that was never offered is dropped rather than guessed at.
    expect(got.find((r) => r.id === 'length')).toBeUndefined();
    expect(got.find((r) => r.id === 'nonsense')).toBeUndefined();
  });

  it('reads an empty or shapeless reply as nothing at all', () => {
    expect(parseDecisions(null)).toEqual([]);
    expect(parseDecisions({ reply: 'hello' })).toEqual([]);
    expect(parseDecisions([])).toEqual([]);
  });
});

describe('OpenRouterDecider', () => {
  const decider = (content: string) => new OpenRouterDecider({ apiKey: 'test', model: 'google/gemini-decision-2', fetch: fakeFetch(content) });

  it('asks once and returns the codes, reading around any prose the model wrapped them in', async () => {
    const got = await decider('Here you go:\n{"answers":[{"id":"outcome","probability":0.12},{"id":"own_part","choice":"team"}]}').decide(input);
    expect(got.map((r) => r.id).sort()).toEqual(['outcome', 'own_part']);
  });

  it('fails loudly when there is nothing usable in the reply, so the caller can fall back', async () => {
    await expect(decider('I cannot help with that.').decide(input)).rejects.toThrow(/codes/);
    await expect(decider('{}').decide(input)).rejects.toThrow(/codes/);
  });

  it('fails on an HTTP error', async () => {
    const failing = new OpenRouterDecider({ apiKey: 'test', model: 'm', fetch: fakeFetch('{}', 429) });
    await expect(failing.decide(input)).rejects.toThrow(/429/);
  });
});

describe('buildDecider', () => {
  it('uses the rules by default and with no key, the model only when asked and possible', () => {
    expect(buildDecider({})).toBeInstanceOf(RuleDecider);
    expect(buildDecider({ DECIDER: 'openrouter' })).toBeInstanceOf(RuleDecider); // no key: nothing to call
    expect(buildDecider({ DECIDER: 'openrouter', OPENROUTER_API_KEY: 'k' })).toBeInstanceOf(OpenRouterDecider);
    expect(buildDecider({ DECIDER: 'off' })).toBeNull();
  });
});

describe('RuleDecider', () => {
  it('never touches the network and answers every question', async () => {
    const got = await new RuleDecider().decide(input);
    expect(got.map((r) => r.id).sort()).toEqual(HINT_QUESTIONS.map((q) => q.id).sort());
  });
});
