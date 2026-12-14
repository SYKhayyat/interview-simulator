// Small fetch helpers shared by every provider adapter.
export class ProviderError extends Error {
  constructor(readonly provider: string, readonly status: number, body: string) {
    super(`${provider} ${status}: ${body.slice(0, 500)}`);
  }
}

export type FetchLike = typeof fetch;

/** POSTs JSON. `signal` cancels the request when the caller gives up (a timeout), so it is not paid for twice. */
export async function postJson<T>(f: FetchLike, provider: string, url: string, headers: Record<string, string>, body: unknown, signal?: AbortSignal): Promise<T> {
  const res = await f(url, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body), signal });
  const text = await res.text();
  if (!res.ok) throw new ProviderError(provider, res.status, text);
  return JSON.parse(text) as T;
}

/** USD per million tokens [input, output]. Unknown models cost null (shown as "n/a"). */
export const PRICES: Record<string, [number, number]> = {
  'gemini-2.5-flash': [0.3, 2.5],
  'gemini-2.5-flash-lite': [0.1, 0.4],
  'gemini-2.5-pro': [1.25, 10],
  'gemini-3-flash-preview': [0.5, 3],
  'gemini-3.5-flash-lite': [0.3, 2.5],
  // OpenRouter ids (OpenRouter also reports each call's cost, which wins over these).
  'deepseek/deepseek-v4.1-flash-1017': [0.045, 0.25],
  'deepseek/deepseek-v4.1-flash': [0.05, 0.48],
  'deepseek/deepseek-v4-pro': [0.573, 1.544],
  'qwen/qwen4-max': [1.425, 4.275],
  'qwen/qwen3.8-omni-flash': [0.15, 0.47],
  'xiaomi/mimo-v2.6-flash': [0.14, 0.28],
  'google/gemini-3.8-flash': [0.825, 4.125],
  'z-ai/glm-5.4': [1.4, 4.4],
  'z-ai/glm-5.3': [0.07, 1.4],
  'claude-haiku-5-5': [1, 5],
  'claude-sonnet-5-5': [3, 15],
  'claude-opus-5-5': [5, 25],
  'claude-haiku-4-5': [1, 5],
  'claude-sonnet-4-5': [3, 15],
  'gpt-5-mini': [0.25, 2],
  'gpt-5-nano': [0.05, 0.4],
  'gpt-5': [1.25, 10],
  'gpt-4o-mini': [0.15, 0.6],
  'deepseek-chat': [0.28, 0.42],
  'deepseek-reasoner': [0.28, 0.42],
  'qwen-plus': [0.4, 1.2],
  'qwen-flash': [0.05, 0.4],
  'kimi-k2-turbo-preview': [1.15, 8],
  'glm-4.6': [0.6, 2.2],
};

export function priceFor(model: string, inTok: number | null, outTok: number | null, override?: [number, number]): number | null {
  const p = override ?? PRICES[model];
  if (!p || inTok === null || outTok === null) return null;
  return (inTok * p[0] + outTok * p[1]) / 1_000_000;
}
