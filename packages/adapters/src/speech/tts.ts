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
  private async request(text: string, signal?: AbortSignal): Promise<Response> {
    const f: FetchLike = this.o.fetch ?? ((...a) => fetch(...a));
    // mip_opt_out keeps the question text out of the model improvement programme.
    const res = await f(`https://api.deepgram.com/v1/speak?model=${encodeURIComponent(this.model)}&mip_opt_out=true`, {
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
  /** Deepgram sends audio as it is made: the first bytes come long before the last. */
  async stream(text: string, signal?: AbortSignal): Promise<SpeechStream> {
    return streamOf(await this.request(text, signal), (text.length * 30) / 1_000_000);
  }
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
