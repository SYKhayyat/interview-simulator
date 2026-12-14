// Stretches of a recording where the microphone sent nothing at all. A real
// room is never perfectly silent, so exact digital silence means the voice was
// cut before recording (the browser's sound processing, a muted or dropped
// device), not that the candidate stopped talking.

export interface Span { startMs: number; endMs: number }

/** Rounds to zero in 16-bit audio. */
const DIGITAL_SILENCE = 1 / 65_536;
/**
 * A 20 ms frame is lost when most of its samples are zero. Decoding and
 * resampling leave a little residue in a lost stretch (2% of samples a step or
 * two off zero); a quiet room has 2–3% zero samples.
 */
const FRAME_MS = 20;
const DEAD_SHARE = 0.6;
/** Shorter gaps are codec frames and clicks, not lost speech. */
const MIN_LOST_MS = 400;

export function findLostAudio(samples: Float32Array, sampleRate: number, minMs = MIN_LOST_MS): Span[] {
  const out: Span[] = [];
  const frame = Math.max(1, Math.round((sampleRate * FRAME_MS) / 1000));
  const frames = Math.floor(samples.length / frame);
  let start = -1;
  const close = (end: number) => {
    if (start >= 0 && (end - start) * FRAME_MS >= minMs) out.push({ startMs: start * FRAME_MS, endMs: end * FRAME_MS });
    start = -1;
  };
  for (let f = 0; f < frames; f++) {
    let zeros = 0;
    for (let i = f * frame; i < (f + 1) * frame; i++) if (Math.abs(samples[i]!) < DIGITAL_SILENCE) zeros++;
    if (zeros >= frame * DEAD_SHARE) { if (start < 0) start = f; } else close(f);
  }
  close(frames);
  return out;
}

export const lostMs = (spans: readonly Span[] | null | undefined): number => (spans ?? []).reduce((sum, s) => sum + (s.endMs - s.startMs), 0);

/** Whether any lost stretch touches the time from `fromMs` to `toMs`. */
export const lostBetween = (spans: readonly Span[] | null | undefined, fromMs: number, toMs: number): boolean =>
  (spans ?? []).some((s) => s.startMs < toMs && s.endMs > fromMs);

/** Checks what a browser sent: at most 500 spans, each in order and inside an hour. */
export function parseLostAudio(v: unknown): Span[] | null {
  if (!Array.isArray(v) || v.length > 500) return null;
  const out: Span[] = [];
  for (const x of v) {
    const o = x as Record<string, unknown> | null;
    const s = Number(o?.startMs), e = Number(o?.endMs);
    if (!Number.isFinite(s) || !Number.isFinite(e) || s < 0 || e <= s || e > 3_600_000) return null;
    out.push({ startMs: Math.round(s), endMs: Math.round(e) });
  }
  return out;
}

/**
 * Scales a recording so its loudest moment is near full scale (at most 30
 * times louder). The microphone is recorded as it comes, without the browser's
 * automatic gain, so a quiet one stays quiet until this.
 */
export function normalize(samples: Float32Array, maxGain = 30): Float32Array {
  let peak = 0;
  for (const x of samples) { const a = Math.abs(x); if (a > peak) peak = a; }
  const gain = peak > 0 ? Math.min(maxGain, 0.9 / peak) : 1;
  if (gain <= 1) return samples;
  const out = new Float32Array(samples.length);
  for (let i = 0; i < samples.length; i++) out[i] = samples[i]! * gain;
  return out;
}
