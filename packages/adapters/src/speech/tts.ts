// Text-to-speech strategies. The default is the browser's own voice (free,
// instant), so the server only synthesizes when TTS_PROVIDER says so.
import type { CallMeta, SpeechAudio, SpeechStream, TtsStrategy } from '@isim/core';
import { type FetchLike, ProviderError } from '../llm/http.ts';

export class OpenAiTts implements TtsStrategy {
  readonly provider: string;
  readonly model: string;
  constructor(private readonly o: { apiKey: string; model?: string; voice?: string; baseUrl?: string; name?: string; fetch?: FetchLike }) {
    this.provider = o.name ?? 'openai';
    this.model = o.model ?? 'gpt-4o-mini-tts';
  }
  private async request(text: string, signal?: AbortSignal): Promise<Response> {
    const res = await (this.o.fetch ?? fetch)(`${this.o.baseUrl ?? 'https://api.openai.com/v1'}/audio/speech`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${this.o.apiKey}` },
      body: JSON.stringify({ model: this.model, voice: this.o.voice ?? 'alloy', input: text, response_format: 'mp3' }),
      signal,
    });
    if (!res.ok) throw new ProviderError(this.provider, res.status, await res.text());
    return res;
  }
  async synthesize(text: string, _meta?: CallMeta, signal?: AbortSignal): Promise<SpeechAudio> {
    const res = await this.request(text, signal);
    // ~$15 per million characters.
    return { bytes: new Uint8Array(await res.arrayBuffer()), mime: 'audio/mpeg', costUsd: (text.length * 15) / 1_000_000 };
  }
  async stream(text: string, signal?: AbortSignal): Promise<SpeechStream> {
    return streamOf(await this.request(text, signal), (text.length * 15) / 1_000_000);
  }
}

/** Deepgram Aura-2. Uses the same key as transcription. */
export class DeepgramTts implements TtsStrategy {
  readonly provider = 'deepgram';
  /** The voice is part of the model name: aura-2-<voice>-en. */
  readonly model: string;
  constructor(private readonly o: { apiKey: string; model?: string; voice?: string; fetch?: FetchLike }) {
    this.model = o.model || `aura-2-${(o.voice || 'athena').toLowerCase()}-en`;
  }
  private async request(text: string, signal?: AbortSignal, format = ''): Promise<Response> {
    const f: FetchLike = this.o.fetch ?? ((...a) => fetch(...a));
    const res = await f(`https://api.deepgram.com/v1/speak?model=${encodeURIComponent(this.model)}${format}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Token ${this.o.apiKey}` },
      body: JSON.stringify({ text }),
      signal,
    });
    if (!res.ok) throw new ProviderError(this.provider, res.status, await res.text());
    return res;
  }
  async synthesize(text: string, _meta?: CallMeta, signal?: AbortSignal): Promise<SpeechAudio> {
    const res = await this.request(text, signal);
    // $0.030 per thousand characters.
    return { bytes: new Uint8Array(await res.arrayBuffer()), mime: 'audio/mpeg', costUsd: (text.length * 30) / 1_000_000 };
  }
  /**
   * Deepgram sends audio as it is made: the first bytes come long before the last.
   *
   * Uncompressed on purpose. A browser holds back a fixed number of bytes before
   * it plays anything, and the default MP3 is only 6 KB per second of speech, so
   * most of the question had to be made before its first word was heard. At three
   * times real time, first sound took 3.0 s in Firefox and 2.2 s in Chrome as MP3,
   * and 0.2 s and 0.8 s like this (docs/DECISIONS.md).
   */
  async stream(text: string, signal?: AbortSignal): Promise<SpeechStream> {
    const res = await this.request(text, signal, `&encoding=linear16&sample_rate=${STREAM_RATE}&container=none`);
    if (!res.body) throw new Error('speech reply had no body');
    return { body: startingWith(wavHeader(STREAM_RATE), res.body), mime: 'audio/wav', costUsd: (text.length * 30) / 1_000_000 };
  }
}

const STREAM_RATE = 48_000;

/** A header for 16-bit mono sound of unknown length: it says "very long", and the player stops where the bytes do. */
function wavHeader(rate: number): Uint8Array {
  const bytes = new Uint8Array(44);
  const v = new DataView(bytes.buffer);
  const word = (at: number, s: string) => bytes.set(new TextEncoder().encode(s), at);
  word(0, 'RIFF');
  v.setUint32(4, 0x7fffffff, true);
  word(8, 'WAVEfmt ');
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true); // PCM
  v.setUint16(22, 1, true); // mono
  v.setUint32(24, rate, true);
  v.setUint32(28, rate * 2, true);
  v.setUint16(32, 2, true);
  v.setUint16(34, 16, true);
  word(36, 'data');
  v.setUint32(40, 0x7fffffff - 36, true);
  return bytes;
}

/** `rest` with `first` in front; cancelling it cancels `rest`, so speech nobody hears is not fetched. */
function startingWith(first: Uint8Array, rest: ReadableStream<Uint8Array>): ReadableStream<Uint8Array> {
  const reader = rest.getReader();
  return new ReadableStream<Uint8Array>({
    start(c) { c.enqueue(first); },
    async pull(c) {
      const { done, value } = await reader.read();
      if (done) c.close();
      else c.enqueue(value);
    },
    cancel: (why) => reader.cancel(why),
  });
}

function streamOf(res: Response, costUsd: number): SpeechStream {
  if (!res.body) throw new Error('speech reply had no body');
  return { body: res.body, mime: res.headers.get('content-type') || 'audio/mpeg', costUsd };
}

export class MockTts implements TtsStrategy {
  readonly provider = 'mock';
  readonly model = 'silence';
  async synthesize(): Promise<SpeechAudio> {
    return { bytes: new Uint8Array(0), mime: 'audio/mpeg', costUsd: 0 };
  }
}
