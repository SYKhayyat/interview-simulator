// LLM strategies. Plain fetch, no SDKs, so they run on Workers, Node, Deno and Bun.
import type { LlmRequest, LlmResponse, LlmStrategy } from '@isim/core';
import { type FetchLike, postJson, priceFor } from './http.ts';

export interface ProviderOptions {
  apiKey: string;
  model: string;
  baseUrl?: string;
  /** USD per million tokens [in, out], for models missing from the price table. */
  price?: [number, number];
  fetch?: FetchLike;
  /** Overrides `provider` in logs, e.g. "deepseek" for an OpenAI-compatible endpoint. */
  name?: string;
}

const f = (o: ProviderOptions): FetchLike => o.fetch ?? ((...a) => fetch(...a));

export class AnthropicLlm implements LlmStrategy {
  readonly provider: string;
  readonly model: string;
  constructor(private readonly o: ProviderOptions) { this.provider = o.name ?? 'anthropic'; this.model = o.model; }
  async complete(req: LlmRequest): Promise<LlmResponse> {
    type R = { content: { type: string; text?: string }[]; usage?: { input_tokens: number; output_tokens: number } };
    const system = req.json ? `${req.system}\n\nReply with one JSON object and nothing else.` : req.system;
    const r = await postJson<R>(f(this.o), this.provider, `${this.o.baseUrl ?? 'https://api.anthropic.com'}/v1/messages`,
      { 'x-api-key': this.o.apiKey, 'anthropic-version': '2023-06-01' },
      { model: this.model, max_tokens: req.maxTokens ?? 2000, temperature: req.temperature, system, messages: req.messages }, req.signal);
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
  async complete(req: LlmRequest): Promise<LlmResponse> {
    type R = { choices: { message: { content: string | null } }[]; usage?: { prompt_tokens: number; completion_tokens: number } };
    const body: Record<string, unknown> = {
      model: this.model,
      messages: [{ role: 'system', content: req.system }, ...req.messages],
      max_completion_tokens: req.maxTokens ?? 2000,
    };
    if (this.provider !== 'openai') { body.max_tokens = body.max_completion_tokens; delete body.max_completion_tokens; }
    if (req.temperature !== undefined) body.temperature = req.temperature;
    if (req.json && this.o.jsonMode !== false) body.response_format = { type: 'json_object' };
    const headers: Record<string, string> = this.o.apiKey ? { authorization: `Bearer ${this.o.apiKey}` } : {};
    const r = await postJson<R>(f(this.o), this.provider, `${this.o.baseUrl ?? 'https://api.openai.com/v1'}/chat/completions`, headers, body, req.signal);
    const i = r.usage?.prompt_tokens ?? null, o = r.usage?.completion_tokens ?? null;
    return { text: r.choices[0]?.message.content ?? '', inputTokens: i, outputTokens: o, costUsd: priceFor(this.model, i, o, this.o.price) };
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
    const r = await postJson<R>(f(this.o), this.provider, `${base}/models/${encodeURIComponent(this.model)}:generateContent`,
      { 'x-goog-api-key': this.o.apiKey },
      {
        systemInstruction: { parts: [{ text: req.system }] },
        contents: req.messages.map((m) => ({ role: m.role === 'assistant' ? 'model' : 'user', parts: [{ text: m.content }] })),
        generationConfig,
      }, req.signal);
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
  openrouter: { baseUrl: 'https://openrouter.ai/api/v1', model: 'deepseek/deepseek-chat' },
  ollama: { baseUrl: 'http://localhost:11434/v1', model: 'llama3.2' },
  lmstudio: { baseUrl: 'http://localhost:1234/v1', model: 'local-model', jsonMode: false },
};
