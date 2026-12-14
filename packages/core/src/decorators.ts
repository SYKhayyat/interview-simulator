// Decorators: wrap any strategy to add logging or retries without the
// strategy knowing. This is how every AI call lands in the AI call log.
import { errorMessage } from './errors.ts';
import type {
  AudioInput, CallMeta, LlmRequest, LlmResponse, LlmStrategy, SpeechAudio, SttStrategy, Transcription, TtsStrategy,
} from './ports.ts';
import type { AiCall } from './types.ts';

export type AiCallSink = (call: Omit<AiCall, 'id' | 'createdAt'>) => Promise<void>;

/** A sink whose writes run in the background; `drain` waits for those still in flight. */
export type BackgroundSink = AiCallSink & { drain(): Promise<void> };

/**
 * Takes log writes off the AI call's critical path. The caller must `drain`
 * before its runtime may stop (a Worker passes it to `ctx.waitUntil`).
 */
export function backgroundSink(sink: AiCallSink): BackgroundSink {
  const pending = new Set<Promise<void>>();
  const bg = ((call) => {
    const p: Promise<void> = Promise.resolve().then(() => sink(call)).catch(() => {}).finally(() => pending.delete(p));
    pending.add(p);
    return Promise.resolve();
  }) as BackgroundSink;
  bg.drain = async () => { while (pending.size) await Promise.all([...pending]); };
  return bg;
}

/** Logging never fails the call it logs. */
function log(sink: AiCallSink, call: Parameters<AiCallSink>[0]): void {
  try { sink(call).catch(() => {}); } catch { /* ignore */ }
}

const MAX_LOGGED = 20_000;
const clip = (s: string) => (s.length > MAX_LOGGED ? `${s.slice(0, MAX_LOGGED)}…[${s.length - MAX_LOGGED} more chars]` : s);

async function timed<T>(fn: () => Promise<T>): Promise<{ value?: T; error?: unknown; ms: number }> {
  const t0 = Date.now();
  try {
    return { value: await fn(), ms: Date.now() - t0 };
  } catch (error) {
    return { error, ms: Date.now() - t0 };
  }
}

export function loggedLlm(inner: LlmStrategy, sink: AiCallSink): LlmStrategy {
  const run = async (req: LlmRequest, call: () => Promise<LlmResponse>): Promise<LlmResponse> => {
    const r = await timed(call);
    const meta: CallMeta = req.meta ?? { step: 'question', interviewId: null, promptVersion: null };
    log(sink, {
      interviewId: meta.interviewId, step: meta.step, provider: inner.provider, model: inner.model,
      promptVersion: meta.promptVersion,
      // Recordings are logged as their size; the audio itself is already in storage.
      input: clip(JSON.stringify({
        system: req.system,
        messages: req.messages.map(({ attachments, ...m }) => (attachments?.length
          ? { ...m, attachments: attachments.map((x) => `${x.label}: ${x.mime}, ${x.bytes.byteLength} bytes`) } : m)),
      })),
      output: clip(r.value?.text ?? ''), ms: r.ms, costUsd: r.value?.costUsd ?? null,
      error: r.error === undefined ? null : errorMessage(r.error),
    });
    if (r.error !== undefined) throw r.error;
    return r.value!;
  };
  const out: LlmStrategy = {
    provider: inner.provider,
    model: inner.model,
    complete: (req) => run(req, () => inner.complete(req)),
  };
  // Pass streaming through, logged the same way, so the streamed report streams (idea 24).
  if (inner.completeStream) {
    const stream = inner.completeStream.bind(inner);
    out.completeStream = (req, onDelta) => run(req, () => stream(req, onDelta));
  }
  return out;
}

export function loggedStt(inner: SttStrategy, sink: AiCallSink): SttStrategy {
  return {
    provider: inner.provider, model: inner.model, keepsFillers: inner.keepsFillers,
    async transcribe(audio: AudioInput, meta?: CallMeta, signal?: AbortSignal): Promise<Transcription> {
      const r = await timed(() => inner.transcribe(audio, meta, signal));
      log(sink, {
        interviewId: meta?.interviewId ?? null, step: meta?.step ?? 'transcription', provider: inner.provider, model: inner.model,
        promptVersion: null, input: `${audio.mime}, ${audio.bytes.byteLength} bytes`,
        output: clip(r.value ? JSON.stringify({ transcript: r.value.transcript, words: r.value.words.length, durationMs: r.value.durationMs }) : ''),
        ms: r.ms, costUsd: r.value?.costUsd ?? null, error: r.error === undefined ? null : errorMessage(r.error),
      });
      if (r.error !== undefined) throw r.error;
      return r.value!;
    },
  };
}

export function loggedTts(inner: TtsStrategy, sink: AiCallSink): TtsStrategy {
  const out: TtsStrategy = {
    provider: inner.provider, model: inner.model,
    async synthesize(text: string, meta?: CallMeta, signal?: AbortSignal): Promise<SpeechAudio> {
      const r = await timed(() => inner.synthesize(text, meta, signal));
      log(sink, {
        interviewId: meta?.interviewId ?? null, step: 'speech', provider: inner.provider, model: inner.model,
        promptVersion: null, input: clip(text), output: r.value ? `${r.value.mime}, ${r.value.bytes.byteLength} bytes` : '',
        ms: r.ms, costUsd: r.value?.costUsd ?? null, error: r.error === undefined ? null : errorMessage(r.error),
      });
      if (r.error !== undefined) throw r.error;
      return r.value!;
    },
  };
  // Pass streaming through: without it the server builds the whole clip before sending any of it.
  if (inner.stream) {
    const stream = inner.stream.bind(inner);
    out.stream = async (text, signal) => {
      const r = await timed(() => stream(text, signal));
      log(sink, {
        interviewId: null, step: 'speech', provider: inner.provider, model: inner.model,
        promptVersion: null, input: clip(text), output: r.value ? `${r.value.mime}, streamed` : '',
        // `ms` is the wait for the reply to start, which is what the listener feels.
        ms: r.ms, costUsd: r.value?.costUsd ?? null, error: r.error === undefined ? null : errorMessage(r.error),
      });
      if (r.error !== undefined) throw r.error;
      return r.value!;
    };
  }
  return out;
}

/** Provider replies worth waiting out: rate limits and overloads ("model is experiencing high demand"). */
export function isTransient(e: unknown): boolean {
  const status = (e as { status?: unknown } | null)?.status;
  return typeof status === 'number' && (status === 429 || status >= 500);
}

/**
 * Runs `fn`, and once more at once if it throws (the spec's "retry once").
 * An overloaded provider (429 or 5xx) gets more tries instead, after each
 * of `waitsMs` in turn: retrying it straight away just meets the same overload.
 */
export async function retry<T>(fn: () => Promise<T>, onRetry?: (e: unknown) => void, waitsMs: number[] = [1000, 3000]): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await fn();
    } catch (e) {
      const transient = isTransient(e);
      if (attempt >= (transient ? waitsMs.length : 1)) throw e;
      onRetry?.(e);
      if (transient) await new Promise((r) => setTimeout(r, waitsMs[attempt]));
    }
  }
}

/**
 * Gives up on a call that takes too long, and aborts it: `fn` gets a signal
 * to pass down to fetch, so the provider request is cancelled, not orphaned.
 */
export function withTimeout<T>(fn: (signal: AbortSignal) => Promise<T>, ms: number, what: string): Promise<T> {
  const ctl = new AbortController();
  let timer: ReturnType<typeof setTimeout>;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      const e = new Error(`${what} timed out after ${Math.round(ms / 1000)}s`);
      ctl.abort(e);
      reject(e);
    }, ms);
  });
  return Promise.race([Promise.resolve().then(() => fn(ctl.signal)).finally(() => clearTimeout(timer)), timeout]);
}
