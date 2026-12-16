// How an answer sounded, as numbers: pitch over time from the recording, and
// speed phrase by phrase from the word timings. Pure arithmetic on samples, so
// it runs in the browser and gives the same result every time.
import { wordsPerMinute } from './measures.ts';
import type { PitchTrack, ProsodySummary, Word } from './types.ts';

export interface PitchFrame {
  ms: number;
  /** Null when nobody is speaking or the sound has no clear pitch. */
  hz: number | null;
}

export interface Phrase {
  startMs: number;
  endMs: number;
  text: string;
  /** Null for a phrase too short to have a meaningful speed. */
  wpm: number | null;
  /** How far the pitch moved, in semitones; null without enough voiced sound. */
  pitchRange: number | null;
}

export interface Prosody {
  /** Pitch in semitones above or below this answer's usual (median) pitch. */
  contour: { ms: number; semitones: number | null }[];
  phrases: Phrase[];
  medianHz: number;
  /** The typical phrase's pitch movement, in semitones. */
  pitchRange: number | null;
  wpm: number | null;
}

const MIN_HZ = 70;
const MAX_HZ = 400;
const STEP_MS = 20;
const WINDOW_MS = 40;
const SILENCE_RMS = 0.01;
// YIN: how far from perfectly periodic a frame may be and still count as voiced.
const YIN_THRESHOLD = 0.15;

/** Pitch every 20 ms, by the YIN method. Around 8 kHz is plenty for speech. */
export function trackPitch(samples: Float32Array, sampleRate: number): PitchFrame[] {
  const size = Math.round((sampleRate * WINDOW_MS) / 1000);
  const step = Math.round((sampleRate * STEP_MS) / 1000);
  const minLag = Math.floor(sampleRate / MAX_HZ);
  const maxLag = Math.ceil(sampleRate / MIN_HZ);
  const d = new Float64Array(maxLag + 2);
  const out: PitchFrame[] = [];
  for (let start = 0; start + size + maxLag + 1 < samples.length; start += step) {
    const ms = Math.round(((start + size / 2) / sampleRate) * 1000);
    let energy = 0;
    for (let i = start; i < start + size; i++) energy += samples[i]! * samples[i]!;
    if (Math.sqrt(energy / size) < SILENCE_RMS) { out.push({ ms, hz: null }); continue; }

    // Difference at each lag, divided by the average difference so far.
    let sum = 0;
    d[0] = 1;
    for (let lag = 1; lag <= maxLag + 1; lag++) {
      let diff = 0;
      for (let i = start; i < start + size; i++) {
        const x = samples[i]! - samples[i + lag]!;
        diff += x * x;
      }
      sum += diff;
      d[lag] = sum > 0 ? (diff * lag) / sum : 1;
    }
    let lag = minLag;
    while (lag <= maxLag && d[lag]! >= YIN_THRESHOLD) lag++;
    if (lag > maxLag) { out.push({ ms, hz: null }); continue; }
    while (lag < maxLag && d[lag + 1]! < d[lag]!) lag++;
    // A parabola through the dip gives the period between two samples.
    const a = d[lag - 1]!, b = d[lag]!, c = d[lag + 1]!;
    const bend = a - 2 * b + c;
    const exact = bend > 0 ? lag + (a - c) / (2 * bend) : lag;
    out.push({ ms, hz: sampleRate / exact });
  }
  return out;
}

const percentile = (sorted: number[], p: number) => sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))]!;
const median = (values: number[]) => percentile([...values].sort((a, b) => a - b), 0.5);

/** Splits at sentence ends and breaths, and breaks up very long runs. */
export function splitPhrases(words: Word[]): Word[][] {
  const out: Word[][] = [];
  let current: Word[] = [];
  words.forEach((w, i) => {
    current.push(w);
    const next = words[i + 1];
    const breath = next && next.startMs - w.endMs >= 500;
    const sentenceEnd = /[.!?]$/.test(w.text);
    const longEnough = current.length >= 5;
    if (!next || next.startMs - w.endMs >= 1500 || (longEnough && (breath || sentenceEnd)) || current.length >= 15) {
      out.push(current);
      current = [];
    }
  });
  return out;
}

/** Null when there is too little speech to say anything. */
export function analyzeProsody(frames: PitchFrame[], words: Word[]): Prosody | null {
  if (words.length === 0) return null;
  // Only count sound while a word was being said, so room noise stays out.
  let w = 0;
  const inWords = frames.map((f) => {
    while (w < words.length && words[w]!.endMs < f.ms) w++;
    return w < words.length && f.ms >= words[w]!.startMs ? f.hz : null;
  });
  const voiced = inWords.filter((hz): hz is number => hz !== null);
  if (voiced.length < 50) return null;
  const medianHz = median(voiced);

  const raw = inWords.map((hz) => {
    if (hz === null) return null;
    const st = 12 * Math.log2(hz / medianHz);
    // More than an octave from usual is the tracker jumping, not the voice.
    return Math.abs(st) > 12 ? null : st;
  });
  // A median of five frames removes single-frame glitches.
  const contour = frames.map((f, i) => {
    if (raw[i] === null) return { ms: f.ms, semitones: null };
    const near = raw.slice(Math.max(0, i - 2), i + 3).filter((v): v is number => v !== null);
    return { ms: f.ms, semitones: median(near) };
  });

  const phrases: Phrase[] = splitPhrases(words).map((ws) => {
    const startMs = ws[0]!.startMs;
    const endMs = ws[ws.length - 1]!.endMs;
    const pitches = contour.filter((c) => c.semitones !== null && c.ms >= startMs && c.ms <= endMs).map((c) => c.semitones!).sort((a, b) => a - b);
    return {
      startMs, endMs,
      text: ws.map((x) => x.text).join(' '),
      wpm: ws.length >= 4 && endMs > startMs ? Math.round(ws.length / ((endMs - startMs) / 60_000)) : null,
      // The middle 80%, so one stray frame does not set the range.
      pitchRange: pitches.length >= 20 ? Math.round((percentile(pitches, 0.9) - percentile(pitches, 0.1)) * 10) / 10 : null,
    };
  });

  const ranges = phrases.flatMap((p) => (p.pitchRange === null ? [] : [p.pitchRange]));
  return {
    contour, phrases, medianHz,
    pitchRange: ranges.length ? median(ranges) : null,
    // The same figure the Pace tile shows.
    wpm: wordsPerMinute(words),
  };
}

/** Pitch movement in plain words: the semitone figure means nothing to most people. */
export function pitchWords(semitones: number): string {
  if (semitones < 2) return 'Flat';
  if (semitones < 4) return 'Some variety';
  if (semitones < 8) return 'Lively';
  return 'Very lively';
}

/** The part of a Prosody worth storing with the answer: no frame-by-frame contour. */
export function summarizeProsody(p: Prosody): ProsodySummary {
  const r1 = (x: number | null) => (x === null ? null : Math.round(x * 10) / 10);
  return {
    medianHz: Math.round(p.medianHz),
    pitchRange: r1(p.pitchRange),
    phrases: p.phrases.map((x) => ({ startMs: Math.round(x.startMs), endMs: Math.round(x.endMs), wpm: x.wpm, pitchRange: r1(x.pitchRange) })),
  };
}

/** Packs pitch frames for storage: whole Hz, 0 for unvoiced. */
export function packPitch(frames: PitchFrame[]): PitchTrack {
  return { stepMs: STEP_MS, hz: frames.map((f) => (f.hz === null ? 0 : Math.round(f.hz))) };
}

export function unpackPitch(p: PitchTrack): PitchFrame[] {
  return p.hz.map((hz, i) => ({ ms: i * p.stepMs, hz: hz > 0 ? hz : null }));
}

/**
 * The typical phrase's pitch movement from a pitch track alone, with no
 * transcript: runs of voiced sound, split where the voice stops for a moment.
 * The voice warm-up is recorded but never transcribed, and this is what it can
 * still say about the voice — the same middle-80% figure an answer gets.
 */
export function pitchRangeOfTrack(pitch: PitchTrack | null | undefined): number | null {
  if (!pitch?.hz.length) return null;
  const frames = unpackPitch(pitch);
  const voiced = frames.filter((f): f is PitchFrame & { hz: number } => f.hz !== null);
  if (voiced.length < 50) return null;
  const medianHz = median(voiced.map((f) => f.hz));
  // A phrase ends at a gap in the voice long enough to be a breath.
  const runs: (PitchFrame & { hz: number })[][] = [];
  let run: (PitchFrame & { hz: number })[] = [];
  let lastMs = -Infinity;
  for (const f of voiced) {
    if (run.length && f.ms - lastMs > 300) { runs.push(run); run = []; }
    run.push(f);
    lastMs = f.ms;
  }
  if (run.length) runs.push(run);
  const ranges = runs.flatMap((r) => {
    const st = r.map((f) => 12 * Math.log2(f.hz / medianHz)).filter((v) => Math.abs(v) <= 12).sort((a, b) => a - b);
    // Fewer frames than this is one held sound, not a phrase.
    return st.length >= 20 ? [percentile(st, 0.9) - percentile(st, 0.1)] : [];
  });
  return ranges.length ? Math.round(median(ranges) * 10) / 10 : null;
}

/** The prosody summary of one answer, or null without a pitch track or words. */
export function prosodyOf(pitch: PitchTrack | null | undefined, words: Word[]): ProsodySummary | null {
  if (!pitch?.hz.length || words.length === 0) return null;
  const p = analyzeProsody(unpackPitch(pitch), words);
  return p ? summarizeProsody(p) : null;
}

/** Accepts a pitch track sent by a browser, or null. At most an hour of frames. */
export function parsePitchTrack(v: unknown): PitchTrack | null {
  if (!v || typeof v !== 'object') return null;
  const o = v as Record<string, unknown>;
  if (o.stepMs !== STEP_MS || !Array.isArray(o.hz) || o.hz.length === 0 || o.hz.length > 180_000) return null;
  const hz = o.hz.map((x) => (typeof x === 'number' && Number.isFinite(x) && x >= MIN_HZ / 2 && x <= MAX_HZ * 2 ? Math.round(x) : 0));
  return { stepMs: STEP_MS, hz };
}
