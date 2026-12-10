// Text-to-speech strategies. The default is the browser's own voice (free,
// instant), so the server only synthesizes when TTS_PROVIDER says so.
import type { CallMeta, SpeechAudio, TtsStrategy } from '@isim/core';
import { type FetchLike, ProviderError } from '../llm/http.ts';

export class OpenAiTts implements TtsStrategy {
  readonly provider: string;
  readonly model: string;
  constructor(private readonly o: { apiKey: string; model?: string; voice?: string; baseUrl?: string; name?: string; fetch?: FetchLike }) {
    this.provider = o.name ?? 'openai';
    this.model = o.model ?? 'gpt-4o-mini-tts';
  }
  async synthesize(text: string, _meta?: CallMeta, signal?: AbortSignal): Promise<SpeechAudio> {
    const res = await (this.o.fetch ?? fetch)(`${this.o.baseUrl ?? 'https://api.openai.com/v1'}/audio/speech`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${this.o.apiKey}` },
      body: JSON.stringify({ model: this.model, voice: this.o.voice ?? 'alloy', input: text, response_format: 'mp3' }),
      signal,
    });
    if (!res.ok) throw new ProviderError(this.provider, res.status, await res.text());
    // ~$15 per million characters.
    return { bytes: new Uint8Array(await res.arrayBuffer()), mime: 'audio/mpeg', costUsd: (text.length * 15) / 1_000_000 };
  }
}

export class MockTts implements TtsStrategy {
  readonly provider = 'mock';
  readonly model = 'silence';
  async synthesize(): Promise<SpeechAudio> {
    return { bytes: new Uint8Array(0), mime: 'audio/mpeg', costUsd: 0 };
  }
}
