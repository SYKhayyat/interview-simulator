import { describe, expect, it } from 'vitest';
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

  it('picks the voice through the model name', async () => {
    let url = '';
    const tts = new DeepgramTts({ apiKey: 'k', voice: 'Pluto', fetch: async (u) => { url = String(u); return new Response(new Uint8Array([1, 2])); } });
    expect((await tts.synthesize('Hi')).bytes).toHaveLength(2);
    expect(url).toContain('model=aura-2-pluto-en');
  });

  it('streams speech as the provider sends it', async () => {
    const tts = new DeepgramTts({ apiKey: 'k', fetch: async () => new Response(new Uint8Array([1, 2, 3]), { headers: { 'content-type': 'audio/mpeg' } }) });
    const s = await tts.stream('Hi');
    expect(s.mime).toBe('audio/mpeg');
    expect(new Uint8Array(await new Response(s.body).arrayBuffer())).toHaveLength(3);
  });
});
