// Speech-to-text strategies. The report needs word timings and kept fillers,
// so Deepgram (filler_words=true) is the default; Whisper-style endpoints work
// but tend to drop "um" and "uh" (keepsFillers = false shows that in the UI).
import type { AudioInput, CallMeta, SttStrategy, Transcription, Word } from '@isim/core';
import { type FetchLike, ProviderError } from '../llm/http.ts';

const ff = (f?: FetchLike): FetchLike => f ?? ((...a) => fetch(...a));
const perMinute = (usd: number, ms: number | null) => (ms === null ? null : (usd * ms) / 60000);

export class DeepgramStt implements SttStrategy {
  readonly provider = 'deepgram';
  readonly keepsFillers = true;
  readonly model: string;
  constructor(private readonly o: { apiKey: string; model?: string; fetch?: FetchLike; usdPerMinute?: number }) {
    this.model = o.model ?? 'nova-3';
  }
  async transcribe(audio: AudioInput, _meta?: CallMeta, signal?: AbortSignal): Promise<Transcription> {
    // mip_opt_out keeps the recording out of Deepgram's model improvement programme.
    // It goes on the shared query below, so the retry without key terms carries it too.
    const q = new URLSearchParams({ model: this.model, language: 'en', filler_words: 'true', punctuate: 'true', smart_format: 'false', mip_opt_out: 'true' });
    const send = (query: URLSearchParams) => ff(this.o.fetch)(`https://api.deepgram.com/v1/listen?${query}`, {
      method: 'POST', headers: { authorization: `Token ${this.o.apiKey}`, 'content-type': audio.mime.split(';')[0] || 'audio/webm' }, body: new Blob([audio.bytes as BlobPart]), signal,
    });
    // Key term prompting exists on Nova-3 only.
    const terms = this.model.startsWith('nova-3') ? audio.keyterms ?? [] : [];
    const withTerms = new URLSearchParams(q);
    for (const t of terms) withTerms.append('keyterm', t);
    let res = await send(withTerms);
    // A rejected word list must not cost the candidate the answer.
    const dropped = res.status === 400 && terms.length > 0;
    if (dropped) res = await send(q);
    const text = await res.text();
    if (!res.ok) throw new ProviderError('deepgram', res.status, text);
    type W = { word: string; punctuated_word?: string; start: number; end: number };
    const r = JSON.parse(text) as { metadata?: { duration?: number }; results?: { channels?: { alternatives?: { transcript: string; words?: W[] }[] }[] } };
    const alt = r.results?.channels?.[0]?.alternatives?.[0];
    const words: Word[] = (alt?.words ?? []).map((w) => ({ text: w.punctuated_word ?? w.word, startMs: Math.round(w.start * 1000), endMs: Math.round(w.end * 1000) }));
    const durationMs = r.metadata?.duration !== undefined ? Math.round(r.metadata.duration * 1000) : null;
    return { transcript: alt?.transcript?.trim() ?? '', words, durationMs, costUsd: perMinute((this.o.usdPerMinute ?? 0.0043) + (terms.length && !dropped ? 0.0013 : 0), durationMs) };
  }
}

/** OpenAI /audio/transcriptions and compatibles (Groq, local whisper servers). */
export class WhisperStt implements SttStrategy {
  readonly provider: string;
  readonly model: string;
  readonly keepsFillers = false;
  constructor(private readonly o: { apiKey: string; model?: string; baseUrl?: string; name?: string; fetch?: FetchLike; usdPerMinute?: number; prompt?: string }) {
    this.provider = o.name ?? 'openai';
    this.model = o.model ?? 'whisper-1';
  }
  async transcribe(audio: AudioInput, _meta?: CallMeta, signal?: AbortSignal): Promise<Transcription> {
    const form = new FormData();
    const ext = audio.mime.includes('mp4') ? 'mp4' : audio.mime.includes('ogg') ? 'ogg' : audio.mime.includes('wav') ? 'wav' : 'webm';
    form.append('file', new Blob([audio.bytes as BlobPart], { type: audio.mime }), `answer.${ext}`);
    form.append('model', this.model);
    form.append('response_format', 'verbose_json');
    form.append('timestamp_granularities[]', 'word');
    // A prompt full of fillers nudges Whisper to keep them.
    // Expected words go first: Whisper keeps the end of a long prompt.
    const expected = audio.keyterms?.length ? `Words that may come up: ${audio.keyterms.join(', ')}. ` : '';
    form.append('prompt', expected + (this.o.prompt ?? 'Umm, let me think, like, hmm... uh, I mean, you know, so, um, yeah.'));
    const headers: Record<string, string> = this.o.apiKey ? { authorization: `Bearer ${this.o.apiKey}` } : {};
    const res = await ff(this.o.fetch)(`${this.o.baseUrl ?? 'https://api.openai.com/v1'}/audio/transcriptions`, { method: 'POST', headers, body: form, signal });
    const text = await res.text();
    if (!res.ok) throw new ProviderError(this.provider, res.status, text);
    const r = JSON.parse(text) as { text: string; duration?: number; words?: { word: string; start: number; end: number }[] };
    const words = (r.words ?? []).map((w) => ({ text: w.word.trim(), startMs: Math.round(w.start * 1000), endMs: Math.round(w.end * 1000) }));
    const durationMs = r.duration !== undefined ? Math.round(r.duration * 1000) : null;
    return { transcript: r.text.trim(), words, durationMs, costUsd: perMinute(this.o.usdPerMinute ?? 0.006, durationMs) };
  }
}

/**
 * Offline STT. Audio sent as text/plain is taken as the transcript (used by
 * the CLI, MCP server and tests); anything else gets a canned answer.
 * Words are timed at 150 wpm after a 2 s pause.
 */
export class MockStt implements SttStrategy {
  readonly provider = 'mock';
  readonly model = 'mock-stt';
  readonly keepsFillers = true;
  async transcribe(audio: AudioInput): Promise<Transcription> {
    const transcript = audio.mime.startsWith('text/')
      ? new TextDecoder().decode(audio.bytes).trim()
      : 'So, um, in my last project our team missed a deadline, and I, like, set up daily check-ins. We shipped two days later and the client renewed.';
    return { transcript, words: timeWords(transcript, 2000), durationMs: null, costUsd: 0 };
  }
}

export function timeWords(transcript: string, startMs: number, wpm = 150): Word[] {
  const step = 60000 / wpm;
  return transcript.split(/\s+/).filter(Boolean).map((text, i) => ({
    text, startMs: Math.round(startMs + i * step), endMs: Math.round(startMs + (i + 1) * step - 50),
  }));
}
