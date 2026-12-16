// Two ways to read one answer at the seam between questions:
//  - the rules, offline and free, which only see what words are there;
//  - a decision model, which sees meaning but writes nothing: it answers a fixed
//    list of yes/no and choice questions, and every word the candidate reads is
//    written in packages/core/src/decide.ts.
import {
  HINT_QUESTIONS, rulesDecide, type AiCallSink, type Clock, type DecideInput, type DecideResult, type DeciderStrategy, type IdGenerator,
} from '@isim/core';
import type { FetchLike } from './http.ts';

/** Answers from the words alone. Always available, and what the tests run on. */
export class RuleDecider implements DeciderStrategy {
  readonly id = 'rules';
  async decide({ turn, transcript }: DecideInput): Promise<DecideResult[]> {
    return rulesDecide(turn, transcript);
  }
}

const SYSTEM = [
  'You read one answer from a mock job interview and answer a fixed list of questions about it.',
  'You do not write anything else. No advice, no summary, no notes.',
  'Reply with JSON only, in this shape: {"answers": [{"id": "answered", "probability": 0.9}, {"id": "own_part", "choice": "own"}]}',
  'probability is how sure you are the statement is true, from 0.01 to 0.99. choice must be one of the options given.',
].join('\n');

const userPrompt = (prompt: string, transcript: string): string => [
  'The interview question:',
  prompt,
  '',
  'The answer:',
  transcript,
  '',
  'Answer each of these. Use its id exactly.',
  ...HINT_QUESTIONS.map((q) => `- ${q.id} (${q.kind === 'choice' ? `one of: ${(q.options ?? []).join(', ')}` : 'yes/no as a probability'}): ${q.text}`),
].join('\n');

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? Math.min(0.99, Math.max(0.01, v)) : null);

/** Keeps the ids and shapes we asked for and drops anything else the model sends. */
export function parseDecisions(value: unknown): DecideResult[] {
  const list = Array.isArray(value) ? value : (value as Record<string, unknown> | null)?.answers;
  if (!Array.isArray(list)) return [];
  const out: DecideResult[] = [];
  for (const q of HINT_QUESTIONS) {
    const raw = list.find((x) => (x as Record<string, unknown> | null)?.id === q.id) as Record<string, unknown> | undefined;
    if (!raw) continue;
    if (q.kind === 'yes_no') {
      const p = num(raw.probability ?? raw.score);
      if (p !== null) out.push({ id: q.id, kind: 'yes_no', probability: p });
    } else {
      const choice = typeof raw.choice === 'string' ? raw.choice.trim().toLowerCase() : '';
      if ((q.options as readonly string[]).includes(choice)) out.push({ id: q.id, kind: 'choice', choice });
    }
  }
  return out;
}

/**
 * The decision model, through OpenRouter (the provider this app already uses).
 * Called with a short timeout by the simulator, and every failure falls back to
 * the rules: a hint is a courtesy, never something an answer waits on.
 */
export class OpenRouterDecider implements DeciderStrategy {
  readonly id: string;
  constructor(private readonly o: {
    apiKey: string;
    model: string;
    baseUrl?: string;
    fetch?: FetchLike;
    /** Every AI call is logged; this one too, at a step of its own. */
    sink?: AiCallSink;
  }) {
    this.id = `openrouter/${o.model}`;
  }

  async decide({ turn, transcript, signal }: DecideInput): Promise<DecideResult[]> {
    const f: FetchLike = this.o.fetch ?? ((...a) => fetch(...a));
    const startedMs = Date.now();
    const ask = userPrompt(turn.prompt, transcript);
    const res = await f(`${this.o.baseUrl ?? 'https://openrouter.ai/api/v1'}/chat/completions`, {
      method: 'POST',
      signal,
      headers: {
        authorization: `Bearer ${this.o.apiKey}`,
        'content-type': 'application/json',
        // OpenRouter uses these to attribute the call; no data leaves the request.
        'x-title': 'Interview Simulator',
      },
      body: JSON.stringify({
        model: this.o.model,
        temperature: 0,
        // The decision model replies with codes only; a small cap keeps it from ever writing prose.
        max_tokens: 400,
        response_format: { type: 'json_object' },
        messages: [{ role: 'system', content: SYSTEM }, { role: 'user', content: ask }],
      }),
    });
    if (!res.ok) throw new Error(`The decision model answered ${res.status}.`);
    const body = (await res.json()) as { choices?: { message?: { content?: string | null } }[] };
    const text = body.choices?.[0]?.message?.content ?? '';
    const start = text.indexOf('{');
    const end = text.lastIndexOf('}');
    if (start < 0 || end <= start) throw new Error('The decision model wrote no codes.');
    const parsed = parseDecisions(JSON.parse(text.slice(start, end + 1)));
    if (parsed.length === 0) throw new Error('The decision model answered with no usable codes.');
    // Logged like every other AI call: what was asked, what came back, how long it took.
    // No price: a decision model is billed by its input alone and reports no cost.
    await this.o.sink?.({
      interviewId: turn.interviewId, step: 'decision', provider: 'openrouter', model: this.o.model, promptVersion: 'decide-v1',
      input: ask.slice(0, 4000), output: JSON.stringify(parsed).slice(0, 4000), ms: Date.now() - startedMs, costUsd: null, error: null,
    }).catch(() => { /* a lost log line never costs a hint */ });
    return parsed;
  }
}

/** Which decider this deployment has: the model when a key is there, the rules otherwise. */
export function buildDecider(
  env: Record<string, string | undefined>,
  fetch?: FetchLike,
  log?: { sink: AiCallSink; ids: IdGenerator; clock: Clock },
): DeciderStrategy | null {
  const how = (env.DECIDER ?? 'rules').trim().toLowerCase();
  if (how === 'off' || how === 'none') return null;
  const key = env.OPENROUTER_API_KEY;
  if (how === 'openrouter' && key) {
    return new OpenRouterDecider({
      apiKey: key, model: env.DECIDER_MODEL || 'google/gemini-decision-2', baseUrl: env.DECIDER_BASE_URL, fetch,
      ...(log ? { sink: log.sink } : {}),
    });
  }
  return new RuleDecider();
}
