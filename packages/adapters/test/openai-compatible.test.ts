import { describe, expect, it } from 'vitest';
import { buildLlm, forAudioChat, OpenAiCompatibleLlm } from '../src/index.ts';

type Body = Record<string, any>;
function capture(reply: Body = { choices: [{ message: { content: '{"ok":true}' } }], usage: { prompt_tokens: 10, completion_tokens: 5 } }) {
  const sent: Body[] = [];
  const fetch = (async (_url: string, init: RequestInit) => {
    sent.push(JSON.parse(String(init.body)));
    return new Response(JSON.stringify(reply), { status: 200, headers: { 'content-type': 'application/json' } });
  }) as typeof globalThis.fetch;
  return { sent, fetch };
}
const req = (attachments?: { label: string; mime: string; bytes: Uint8Array }[]) => ({
  system: 'sys', messages: [{ role: 'user' as const, content: 'hello', attachments }], maxTokens: 300, json: true,
});

describe('OpenAiCompatibleLlm on OpenRouter', () => {
  it('sends reasoning effort, asks for cost, and uses the reported cost', async () => {
    const { sent, fetch } = capture({ choices: [{ message: { content: 'hi' } }], usage: { prompt_tokens: 10, completion_tokens: 5, cost: 0.0042 } });
    const llm = buildLlm({ LLM_PROVIDER: 'openrouter', OPENROUTER_API_KEY: 'k', LLM_REASONING: 'none' }, 'LLM', fetch);
    const r = await llm.complete(req());
    expect(llm.model).toBe('deepseek/deepseek-v4.1-flash-1017');
    expect(sent[0]!.reasoning).toEqual({ effort: 'none', exclude: true });
    expect(sent[0]!.usage).toEqual({ include: true });
    expect(sent[0]!.max_tokens).toBe(300);
    expect(r.costUsd).toBe(0.0042);
  });

  it('falls back to the price table when no cost is reported', async () => {
    const { fetch } = capture();
    const r = await buildLlm({ LLM_PROVIDER: 'openrouter', OPENROUTER_API_KEY: 'k' }, 'LLM', fetch).complete(req());
    expect(r.costUsd).toBeCloseTo((10 * 0.045 + 5 * 0.25) / 1e6);
  });

  it('streams content deltas and reports usage and cost', async () => {
    const enc = new TextEncoder();
    const chunk = (o: unknown) => `data: ${JSON.stringify(o)}\n\n`;
    const sse = [
      chunk({ choices: [{ delta: { content: '{"a":' } }] }),
      chunk({ choices: [{ delta: { content: '1}' } }] }),
      chunk({ choices: [], usage: { prompt_tokens: 3, completion_tokens: 2, cost: 0.01 } }),
      'data: [DONE]\n\n',
    ];
    const fetch = (async () => new Response(new ReadableStream({ start(c) { for (const s of sse) c.enqueue(enc.encode(s)); c.close(); } }), { status: 200, headers: { 'content-type': 'text/event-stream' } })) as unknown as typeof globalThis.fetch;
    const llm = new OpenAiCompatibleLlm({ apiKey: 'k', model: 'm', name: 'openrouter', fetch });
    let streamed = '';
    const r = await llm.completeStream!(req(), (t) => { streamed += t; });
    expect(streamed).toBe('{"a":1}');
    expect(r.text).toBe('{"a":1}');
    expect(r.costUsd).toBe(0.01);
  });

  it('denies data collection on OpenRouter, streamed and not, and sends it to no other provider', async () => {
    const plain = capture();
    await new OpenAiCompatibleLlm({ apiKey: 'k', model: 'm', name: 'openrouter', fetch: plain.fetch }).complete(req());

    const streamed: Body[] = [];
    const enc = new TextEncoder();
    const sseFetch = (async (_url: string, init: RequestInit) => {
      streamed.push(JSON.parse(String(init.body)));
      const sse = [`data: ${JSON.stringify({ choices: [{ delta: { content: 'ok' } }] })}\n\n`, 'data: [DONE]\n\n'];
      return new Response(new ReadableStream({ start(c) { for (const s of sse) c.enqueue(enc.encode(s)); c.close(); } }), { status: 200 });
    }) as unknown as typeof globalThis.fetch;
    await new OpenAiCompatibleLlm({ apiKey: 'k', model: 'm', name: 'openrouter', fetch: sseFetch }).completeStream!(req(), () => {});

    const other = capture();
    await new OpenAiCompatibleLlm({ apiKey: 'k', model: 'm', name: 'deepseek', fetch: other.fetch }).complete(req());

    expect(plain.sent[0]!.provider).toEqual({ data_collection: 'deny' });
    expect(streamed[0]!.provider).toEqual({ data_collection: 'deny' });
    expect(other.sent[0]).not.toHaveProperty('provider');
  });

  it('other providers get reasoning_effort, and nothing when unset', async () => {
    const a = capture(), b = capture();
    await new OpenAiCompatibleLlm({ apiKey: 'k', model: 'm', name: 'deepseek', reasoning: 'low', fetch: a.fetch }).complete(req());
    await new OpenAiCompatibleLlm({ apiKey: 'k', model: 'm', name: 'deepseek', fetch: b.fetch }).complete(req());
    expect(a.sent[0]!.reasoning_effort).toBe('low');
    expect(b.sent[0]).not.toHaveProperty('reasoning_effort');
    expect(b.sent[0]).not.toHaveProperty('reasoning');
  });

  it('sends recordings as labelled input_audio parts', async () => {
    const { sent, fetch } = capture();
    const bytes = new Uint8Array([1, 2, 3]);
    await new OpenAiCompatibleLlm({ apiKey: 'k', model: 'xiaomi/mimo-v2.6-flash', name: 'openrouter', fetch })
      .complete(req([{ label: 'Recording of A1', mime: 'audio/mp4', bytes }]));
    expect(sent[0]!.messages[1].content).toEqual([
      { type: 'text', text: 'hello' },
      { type: 'text', text: 'Recording of A1:' },
      { type: 'input_audio', input_audio: { data: 'AQID', format: 'm4a' } },
    ]);
  });

  it('says so when thinking used up the budget', async () => {
    const { fetch } = capture({ choices: [{ message: { content: '' }, finish_reason: 'length' }] });
    await expect(new OpenAiCompatibleLlm({ apiKey: 'k', model: 'm', name: 'openrouter', fetch }).complete(req()))
      .rejects.toThrow(/ran out of tokens/);
  });
});

describe('forAudioChat', () => {
  it('names formats and refuses unknown ones', () => {
    expect(forAudioChat({ bytes: new Uint8Array(1), mime: 'audio/ogg;codecs=opus' }).format).toBe('ogg');
    expect(forAudioChat({ bytes: new Uint8Array(1), mime: 'audio/wav' }).format).toBe('wav');
    expect(() => forAudioChat({ bytes: new Uint8Array(1), mime: 'audio/x-weird' })).toThrow();
  });
});
