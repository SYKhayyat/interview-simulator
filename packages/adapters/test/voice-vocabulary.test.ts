import { describe, expect, it, vi } from 'vitest';
import { cleanTerms, type AudioInput } from '@isim/core';
import { createNodeSimulator } from '../src/node.ts';
import { buildStrategies, DeepgramStt, DeepgramTts, MockStt } from '../src/index.ts';

const audio: AudioInput = { bytes: new Uint8Array([1]), mime: 'audio/webm', keyterms: ['rebbetzin', 'bris milah'] };
const heard = () => new Response(JSON.stringify({ metadata: { duration: 60 }, results: { channels: [{ alternatives: [{ transcript: 'hello', words: [] }] }] } }));

describe('vocabulary', () => {
  it('keeps short, distinct terms without separators', () => {
    expect(cleanTerms(['Rebbetzin', 'rebbetzin', 'bris, milah', 'x'.repeat(41), 7, ' '])).toEqual(['Rebbetzin', 'bris milah']);
    expect(cleanTerms('rebbetzin')).toEqual([]);
  });

  it('is generated from the target role, saved, and given to the transcriber', async () => {
    const seen: (string[] | undefined)[] = [];
    const original = MockStt.prototype.transcribe;
    MockStt.prototype.transcribe = function (a: AudioInput) { seen.push(a.keyterms); return original.call(this, a); };
    try {
      const { sim, repo } = createNodeSimulator({ env: { LLM_PROVIDER: 'mock', STT_PROVIDER: 'mock' } });
      const a = await sim.acceptNotice(await sim.signIn({ subject: 's', email: 'x@example.edu', name: 'X' }));
      const { interview, turn } = await sim.start(a, { targetRole: 'rabbi', length: 'short' });
      // The word list is made in the background: the first question does not wait for it.
      await sim.drain();
      const terms = ['backlog', 'standup', 'Kubernetes'];
      expect((await repo.getInterview(interview.id))!.strategies.keyterms).toEqual(terms);
      await sim.answer(a, interview.id, { turnId: turn.id, audio: { bytes: new TextEncoder().encode('We shipped it.'), mime: 'text/plain' }, recordingMs: 40_000 });
      expect(seen).toEqual([terms]);
    } finally {
      MockStt.prototype.transcribe = original;
    }
  });

  it('can be switched off', () => {
    expect(buildStrategies({ LLM_PROVIDER: 'mock', VOCABULARY: 'off' }, {} as never).vocabulary).toBeUndefined();
  });

  it('does not hold the first question back while the word list is made', async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    const { sim } = createNodeSimulator({
      env: { LLM_PROVIDER: 'mock', STT_PROVIDER: 'mock' },
      overrides: { vocabulary: { id: 'slow', terms: async () => { await gate; return ['later']; } } },
    });
    const a = await sim.acceptNotice(await sim.signIn({ subject: 's', email: 'x@example.edu', name: 'X' }));
    const started = sim.start(a, { targetRole: 'rabbi', length: 'short' });
    const first = await Promise.race([started.then(() => 'started'), new Promise((r) => setTimeout(() => r('waited'), 500))]);
    expect(first).toBe('started');
    // The background word list is still waited for before the runtime may stop.
    const drained = Promise.race([sim.drain().then(() => 'drained'), new Promise((r) => setTimeout(() => r('waiting'), 100))]);
    expect(await drained).toBe('waiting');
    release();
    await sim.drain();
  });

  it('keeps the runtime alive for the log of a word list that finishes late', async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    let logged = false;
    const { sim } = createNodeSimulator({
      env: { LLM_PROVIDER: 'mock', STT_PROVIDER: 'mock' },
      overrides: { vocabulary: { id: 'slow', terms: async () => {
        await gate;
        void sim.aiSink({} as never);
        return [];
      } } },
    });
    const save = vi.spyOn((sim as any).repo, 'saveAiCall').mockImplementation(async () => {
      await new Promise((r) => setTimeout(r, 30));
      logged = true;
    });
    const a = await sim.acceptNotice(await sim.signIn({ subject: 's', email: 'x@example.edu', name: 'X' }));
    await sim.start(a, { targetRole: 'rabbi', length: 'short' });
    await sim.aiSink.drain();
    logged = false;
    const drained = sim.drain(); // the sink is empty at this point
    release();
    await drained;
    expect(save).toHaveBeenCalled();
    expect(logged).toBe(true);
  });
});

describe('Deepgram', () => {
  it('sends one keyterm parameter per term', async () => {
    let url = '';
    await new DeepgramStt({ apiKey: 'k', fetch: async (u) => { url = String(u); return heard(); } }).transcribe(audio);
    expect(new URL(url).searchParams.getAll('keyterm')).toEqual(['rebbetzin', 'bris milah']);
  });

  it('still transcribes if the word list is rejected', async () => {
    const urls: string[] = [];
    const stt = new DeepgramStt({ apiKey: 'k', fetch: async (u) => { urls.push(String(u)); return urls.length === 1 ? new Response('bad', { status: 400 }) : heard(); } });
    expect((await stt.transcribe(audio)).transcript).toBe('hello');
    expect(urls[1]).not.toContain('keyterm');
  });

  it('opts out of the model improvement programme on the first try and on the retry', async () => {
    const urls: string[] = [];
    const stt = new DeepgramStt({ apiKey: 'k', fetch: async (u) => { urls.push(String(u)); return urls.length === 1 ? new Response('bad', { status: 400 }) : heard(); } });
    await stt.transcribe(audio);
    expect(urls).toHaveLength(2);
    for (const u of urls) expect(new URL(u).searchParams.get('mip_opt_out')).toBe('true');
  });

  it('picks the voice through the model name', async () => {
    let url = '';
    const tts = new DeepgramTts({ apiKey: 'k', voice: 'Pluto', fetch: async (u) => { url = String(u); return new Response(new Uint8Array([1, 2])); } });
    expect((await tts.synthesize('Hi')).bytes).toHaveLength(2);
    expect(url).toContain('model=aura-2-pluto-en');
  });

  it('opts out of the model improvement programme for speech, plain and streamed', async () => {
    const urls: string[] = [];
    const tts = new DeepgramTts({ apiKey: 'k', fetch: async (u) => { urls.push(String(u)); return new Response(new Uint8Array([1, 2])); } });
    await tts.synthesize('Hi');
    await tts.stream('Hi');
    expect(urls).toHaveLength(2);
    for (const u of urls) expect(new URL(u).searchParams.get('mip_opt_out')).toBe('true');
  });

  it('streams speech as the provider sends it', async () => {
    const tts = new DeepgramTts({ apiKey: 'k', fetch: async () => new Response(new Uint8Array([1, 2, 3]), { headers: { 'content-type': 'audio/mpeg' } }) });
    const s = await tts.stream('Hi');
    expect(s.mime).toBe('audio/mpeg');
    expect(new Uint8Array(await new Response(s.body).arrayBuffer())).toHaveLength(3);
  });
});
