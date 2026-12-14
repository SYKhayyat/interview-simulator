import { describe, expect, it } from 'vitest';
import { type AiCallSink, loggedLlm, loggedTts } from '../src/decorators.ts';
import { withFallback } from '../src/fallback.ts';
import type { LlmRequest, LlmStrategy, TtsStrategy } from '../src/ports.ts';

const req: LlmRequest = { system: 's', messages: [{ role: 'user', content: 'hi' }] } as LlmRequest;
const reply = { text: 'ab', inputTokens: 1, outputTokens: 2, costUsd: 0 };
const streaming = (name: string, fail?: { before?: boolean; after?: boolean }): LlmStrategy => ({
  provider: name, model: 'm',
  async complete() { return reply; },
  async completeStream(_r, onDelta) {
    if (fail?.before) throw Object.assign(new Error('busy'), { status: 503 });
    onDelta('a');
    if (fail?.after) throw Object.assign(new Error('busy'), { status: 503 });
    onDelta('b');
    return reply;
  },
});
const sink: AiCallSink = async () => {};

describe('wrappers keep streaming', () => {
  it('loggedLlm passes completeStream through', async () => {
    const llm = loggedLlm(streaming('p'), sink);
    let got = '';
    expect(llm.completeStream).toBeTypeOf('function');
    await llm.completeStream!(req, (t) => { got += t; });
    expect(got).toBe('ab');
  });
  it('loggedTts passes stream through and logs its cost', async () => {
    const tts: TtsStrategy = {
      provider: 'p', model: 'm',
      async synthesize() { throw new Error('should stream'); },
      async stream() { return { body: new ReadableStream<Uint8Array>(), mime: 'audio/mpeg', costUsd: 0.5 }; },
    };
    const logged: unknown[] = [];
    const out = loggedTts(tts, async (row) => { logged.push(row); });
    expect(out.stream).toBeTypeOf('function');
    await out.stream!('hello');
    expect(logged).toMatchObject([{ step: 'speech', costUsd: 0.5 }]);
  });
  it('withFallback streams, and fails over only before the first token', async () => {
    let got = '';
    await withFallback(streaming('p', { before: true }), [streaming('q')]).completeStream!(req, (t) => { got += t; });
    expect(got).toBe('ab');
    got = '';
    await expect(withFallback(streaming('p', { after: true }), [streaming('q')]).completeStream!(req, (t) => { got += t; })).rejects.toThrow('busy');
    expect(got).toBe('a');
  });
});
