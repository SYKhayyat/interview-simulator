// LLM strategies. Plain fetch, no SDKs, so they run on Workers, Node, Deno and Bun.
import type { LlmRequest, LlmResponse, LlmStrategy } from '@isim/core';
import { forAudioChat, forGemini, type Recording } from './audio.ts';
import { type FetchLike, postJson, priceFor, ProviderError } from './http.ts';

export interface ProviderOptions {
  apiKey: string;
  model: string;
  baseUrl?: string;
  /** USD per million tokens [in, out], for models missing from the price table. */
  price?: [number, number];
  fetch?: FetchLike;
  /** Overrides `provider` in logs, e.g. "deepseek" for an OpenAI-compatible endpoint. */
  name?: string;
  /**
   * Reasoning effort for models that think (none, low, medium, high, ...).
   * Thinking tokens count against maxTokens, so a short reply (the interviewer's
   * 300) wants "none" or the answer can come back empty. Unset = the model's default.
   */
  reasoning?: string;
}

const f = (o: ProviderOptions): FetchLike => o.fetch ?? ((...a) => fetch(...a));

/** Anthropic takes no recordings here; it fails loudly instead of ignoring them. */
function noAttachments(provider: string, req: LlmRequest): void {
  if (req.messages.some((m) => m.attachments?.length)) {
    throw new Error(`${provider} cannot listen to recordings here; use Gemini or an audio model on OpenRouter for the audio analyzer.`);
  }
}

/** Base64 without Buffer (Workers), in slices so large recordings do not overflow the call stack. */
export function base64(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

/**
 * Requests are capped at 20 MB and base64 grows bytes by a third, so above
 * this many recording bytes they go through the Files API instead (up to 2 GB
 * a file, kept by Google for at most 48 hours; deleted here right after use).
 */
export const GEMINI_INLINE_BYTES = 14 * 1024 * 1024;

type GeminiPart = { text: string } | { inlineData: { mimeType: string; data: string } } | { fileData: { mimeType: string; fileUri: string } };

/** Uploads one recording with the Files API and waits until Gemini can read it. */
async function geminiUpload(fetchFn: FetchLike, provider: string, base: string, apiKey: string, r: Recording, label: string, signal?: AbortSignal): Promise<{ uri: string; name: string }> {
  const uploadBase = base.replace(/\/(v1[a-z0-9]*)$/, '/upload/$1');
  const start = await fetchFn(`${uploadBase}/files`, {
    method: 'POST', signal,
    headers: {
      'x-goog-api-key': apiKey, 'content-type': 'application/json',
      'X-Goog-Upload-Protocol': 'resumable', 'X-Goog-Upload-Command': 'start',
      'X-Goog-Upload-Header-Content-Length': String(r.bytes.length), 'X-Goog-Upload-Header-Content-Type': r.mime,
    },
    body: JSON.stringify({ file: { display_name: label } }),
  });
  const url = start.headers.get('x-goog-upload-url');
  if (!start.ok || !url) throw new ProviderError(provider, start.status, await start.text());
  const done = await fetchFn(url, {
    method: 'POST', signal,
    headers: { 'X-Goog-Upload-Command': 'upload, finalize', 'X-Goog-Upload-Offset': '0', 'content-length': String(r.bytes.length) },
    body: r.bytes as Uint8Array<ArrayBuffer>,
  });
  const text = await done.text();
  if (!done.ok) throw new ProviderError(provider, done.status, text);
  let file = (JSON.parse(text) as { file: { uri: string; name: string; state?: string } }).file;
  for (let i = 0; file.state === 'PROCESSING' && i < 60; i++) {
    await new Promise((ok) => setTimeout(ok, 1000));
    const res = await fetchFn(`${base}/${file.name}`, { headers: { 'x-goog-api-key': apiKey }, signal });
    if (!res.ok) throw new ProviderError(provider, res.status, await res.text());
    file = (await res.json()) as typeof file;
  }
  if (file.state === 'FAILED' || file.state === 'PROCESSING') throw new Error(`${provider}: the upload of ${label} ${file.state === 'FAILED' ? 'failed' : 'was still processing after a minute'}.`);
  return { uri: file.uri, name: file.name };
}

export class AnthropicLlm implements LlmStrategy {
  readonly provider: string;
  readonly model: string;
  constructor(private readonly o: ProviderOptions) { this.provider = o.name ?? 'anthropic'; this.model = o.model; }
  async complete(req: LlmRequest): Promise<LlmResponse> {
    noAttachments(this.provider, req);
    type R = { content: { type: string; text?: string }[]; usage?: { input_tokens: number; output_tokens: number } };
    const system = req.json ? `${req.system}\n\nReply with one JSON object and nothing else.` : req.system;
    const r = await postJson<R>(f(this.o), this.provider, `${this.o.baseUrl ?? 'https://api.anthropic.com'}/v1/messages`,
      { 'x-api-key': this.o.apiKey, 'anthropic-version': '2023-06-01' },
      { model: this.model, max_tokens: req.maxTokens ?? 2000, temperature: req.temperature, system, messages: req.messages.map((m) => ({ role: m.role, content: m.content })) }, req.signal);
    const text = r.content.filter((c) => c.type === 'text').map((c) => c.text ?? '').join('');
    const i = r.usage?.input_tokens ?? null, o = r.usage?.output_tokens ?? null;
    return { text, inputTokens: i, outputTokens: o, costUsd: priceFor(this.model, i, o, this.o.price) };
  }
}

/** OpenAI Chat Completions, and every compatible endpoint (DeepSeek, Qwen, Kimi, GLM, Groq, Ollama, LM Studio…). */
export class OpenAiCompatibleLlm implements LlmStrategy {
  readonly provider: string;
  readonly model: string;
  constructor(private readonly o: ProviderOptions & { jsonMode?: boolean }) { this.provider = o.name ?? 'openai'; this.model = o.model; }
  private url(): string { return `${this.o.baseUrl ?? 'https://api.openai.com/v1'}/chat/completions`; }
  private headers(): Record<string, string> {
    return { 'content-type': 'application/json', ...(this.o.apiKey ? { authorization: `Bearer ${this.o.apiKey}` } : {}) };
  }
  private payload(req: LlmRequest): Record<string, unknown> {
    // Recordings go as input_audio parts after their label; a model that cannot listen answers with an error.
    const content = (m: LlmRequest['messages'][number]) => !m.attachments?.length ? m.content : [
      { type: 'text', text: m.content },
      ...m.attachments.flatMap((a) => {
        const { bytes, format } = forAudioChat(a);
        return [{ type: 'text', text: `${a.label}:` }, { type: 'input_audio', input_audio: { data: base64(bytes), format } }];
      }),
    ];
    const body: Record<string, unknown> = {
      model: this.model,
      messages: [{ role: 'system', content: req.system }, ...req.messages.map((m) => ({ role: m.role, content: content(m) }))],
      max_completion_tokens: req.maxTokens ?? 2000,
    };
    if (this.provider !== 'openai') { body.max_tokens = body.max_completion_tokens; delete body.max_completion_tokens; }
    if (req.temperature !== undefined) body.temperature = req.temperature;
    if (req.json && this.o.jsonMode !== false) body.response_format = { type: 'json_object' };
    if (this.o.reasoning) {
      if (this.provider === 'openrouter') body.reasoning = { effort: this.o.reasoning, exclude: true };
      else body.reasoning_effort = this.o.reasoning;
    }
    // OpenRouter reports what the call cost, provider fallbacks included, and is
    // told to route only to model providers that keep nothing (data collection
    // deny). Only OpenRouter takes these two fields.
    if (this.provider === 'openrouter') {
      body.usage = { include: true };
      body.provider = { data_collection: 'deny' };
    }
    return body;
  }

  async complete(req: LlmRequest): Promise<LlmResponse> {
    type R = {
      choices: { message: { content: string | null }; finish_reason?: string }[];
      usage?: { prompt_tokens: number; completion_tokens: number; cost?: number };
    };
    const r = await postJson<R>(f(this.o), this.provider, this.url(), this.headers(), this.payload(req), req.signal);
    const text = r.choices[0]?.message.content ?? '';
    // A thinking model can spend the whole budget before answering; say so rather than return nothing.
    if (!text.trim() && r.choices[0]?.finish_reason === 'length') {
      throw new ProviderError(this.provider, 200, `ran out of tokens (${req.maxTokens ?? 2000}) before answering; lower its reasoning effort`);
    }
    const i = r.usage?.prompt_tokens ?? null, o = r.usage?.completion_tokens ?? null;
    return { text, inputTokens: i, outputTokens: o, costUsd: r.usage?.cost ?? priceFor(this.model, i, o, this.o.price) };
  }

  /** Server-sent events: relay each content delta to `onDelta`, keep the whole reply (idea 24). */
  async completeStream(req: LlmRequest, onDelta: (text: string) => void): Promise<LlmResponse> {
    const body = { ...this.payload(req), stream: true, stream_options: { include_usage: true } };
    const res = await f(this.o)(this.url(), { method: 'POST', headers: this.headers(), body: JSON.stringify(body), signal: req.signal });
    if (!res.ok) throw new ProviderError(this.provider, res.status, await res.text());
    if (!res.body) return this.complete(req);
    const reader = res.body.getReader();
    const dec = new TextDecoder();
    let buf = '', text = '';
    let inputTokens: number | null = null, outputTokens: number | null = null, costUsd: number | null = null;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      let i: number;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i).trim();
        buf = buf.slice(i + 1);
        if (!line.startsWith('data:')) continue;
        const data = line.slice(5).trim();
        if (data === '[DONE]') continue;
        try {
          const j = JSON.parse(data) as { choices?: { delta?: { content?: string | null } }[]; usage?: { prompt_tokens?: number; completion_tokens?: number; cost?: number } };
          const d = j.choices?.[0]?.delta?.content;
          if (typeof d === 'string' && d) { text += d; onDelta(d); }
          if (j.usage) {
            inputTokens = j.usage.prompt_tokens ?? inputTokens;
            outputTokens = j.usage.completion_tokens ?? outputTokens;
            if (typeof j.usage.cost === 'number') costUsd = j.usage.cost;
          }
        } catch { /* a partial or keepalive line */ }
      }
    }
    if (!text.trim()) throw new ProviderError(this.provider, 200, 'the streamed reply was empty');
    return { text, inputTokens, outputTokens, costUsd: costUsd ?? priceFor(this.model, inputTokens, outputTokens, this.o.price) };
  }
}

export class GeminiLlm implements LlmStrategy {
  readonly provider: string;
  readonly model: string;
  constructor(private readonly o: ProviderOptions) { this.provider = o.name ?? 'gemini'; this.model = o.model; }
  async complete(req: LlmRequest): Promise<LlmResponse> {
    type R = {
      candidates?: { content?: { parts?: { text?: string }[] } }[];
      usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number; thoughtsTokenCount?: number };
    };
    const base = this.o.baseUrl ?? 'https://generativelanguage.googleapis.com/v1beta';
    const generationConfig: Record<string, unknown> = { maxOutputTokens: req.maxTokens ?? 2000 };
    if (req.temperature !== undefined) generationConfig.temperature = req.temperature;
    if (req.json) generationConfig.responseMimeType = 'application/json';
    // thinkingBudget is a Gemini 2.5 field; Gemini 3 models reject it with 400 INVALID_ARGUMENT.
    if (/^gemini-2\.5-flash/.test(this.model)) generationConfig.thinkingConfig = { thinkingBudget: 0 };
    // Recordings in a format Gemini lists (WebM is repackaged as Ogg), inline when small, uploaded when not.
    const recordings = req.messages.map((m) => (m.attachments ?? []).map((a) => ({ label: a.label, ...forGemini(a) })));
    const total = recordings.flat().reduce((n, a) => n + a.bytes.length, 0);
    const uploaded: string[] = [];
    let r: R;
    try {
      const contents = [];
      for (const [i, m] of req.messages.entries()) {
        const parts: GeminiPart[] = [{ text: m.content }];
        for (const a of recordings[i]!) {
          parts.push({ text: `${a.label}:` });
          if (total <= GEMINI_INLINE_BYTES) parts.push({ inlineData: { mimeType: a.mime, data: base64(a.bytes) } });
          else {
            const file = await geminiUpload(f(this.o), this.provider, base, this.o.apiKey, a, a.label, req.signal);
            uploaded.push(file.name);
            parts.push({ fileData: { mimeType: a.mime, fileUri: file.uri } });
          }
        }
        contents.push({ role: m.role === 'assistant' ? 'model' : 'user', parts });
      }
      r = await postJson<R>(f(this.o), this.provider, `${base}/models/${encodeURIComponent(this.model)}:generateContent`,
        { 'x-goog-api-key': this.o.apiKey },
        { systemInstruction: { parts: [{ text: req.system }] }, contents, generationConfig },
        req.signal);
    } finally {
      // Best effort: Google deletes uploads after 48 hours anyway.
      for (const name of uploaded) void f(this.o)(`${base}/${name}`, { method: 'DELETE', headers: { 'x-goog-api-key': this.o.apiKey } }).catch(() => {});
    }
    const text = r.candidates?.[0]?.content?.parts?.map((p) => p.text ?? '').join('') ?? '';
    const u = r.usageMetadata;
    const i = u?.promptTokenCount ?? null;
    const o = u ? (u.candidatesTokenCount ?? 0) + (u.thoughtsTokenCount ?? 0) : null;
    return { text, inputTokens: i, outputTokens: o, costUsd: priceFor(this.model, i, o, this.o.price) };
  }
}

/** Base URLs for popular OpenAI-compatible providers. Pick one with LLM_PROVIDER. */
export const COMPATIBLE_PRESETS: Record<string, { baseUrl: string; model: string; jsonMode?: boolean }> = {
  deepseek: { baseUrl: 'https://api.deepseek.com', model: 'deepseek-chat' },
  qwen: { baseUrl: 'https://dashscope-intl.aliyuncs.com/compatible-mode/v1', model: 'qwen-plus' },
  kimi: { baseUrl: 'https://api.moonshot.ai/v1', model: 'kimi-k2-turbo-preview' },
  glm: { baseUrl: 'https://api.z.ai/api/paas/v4', model: 'glm-4.6' },
  groq: { baseUrl: 'https://api.groq.com/openai/v1', model: 'llama-3.3-70b-versatile' },
  openrouter: { baseUrl: 'https://openrouter.ai/api/v1', model: 'deepseek/deepseek-v4.1-flash-1017' },
  ollama: { baseUrl: 'http://localhost:11434/v1', model: 'llama3.2' },
  lmstudio: { baseUrl: 'http://localhost:1234/v1', model: 'local-model', jsonMode: false },
};
