// The arithmetic of "Watch it back", kept out of the screen so it can be checked
// without a browser: what to show at which moment, how long to leave the
// coaching up between two answers, and where a link into the recording lands.
import type { Measures, Word } from '@isim/core';

/** A silence worth showing while the answer plays. */
const LONG_SILENCE_MS = 2000;

export interface Marker {
  ms: number;
  kind: 'filler' | 'silence';
  text: string;
}

/** What the measures found, placed on the recording's own clock. */
export function markersOf(m: Measures | undefined, words: Word[], keepsFillers: boolean): Marker[] {
  const out: Marker[] = [];
  // A transcriber that drops fillers leaves a few behind: showing those would read as the whole count.
  if (keepsFillers) for (const f of m?.fillers ?? []) if (f.startMs != null) out.push({ ms: f.startMs, kind: 'filler', text: f.phrase });
  // Silences have no clock of their own in the measures; the word timings do.
  for (let i = 1; i < words.length; i++) {
    const gap = words[i]!.startMs - words[i - 1]!.endMs;
    if (gap >= LONG_SILENCE_MS) out.push({ ms: words[i - 1]!.endMs, kind: 'silence', text: `${(gap / 1000).toFixed(1)} s` });
  }
  return out.sort((a, b) => a.ms - b.ms);
}

/** How long the coaching stays up before the next answer plays: about the time it takes to read it. */
export function coachingMs(...lines: (string | null | undefined)[]): number {
  const words = lines.join(' ').split(/\s+/).filter(Boolean).length;
  return Math.min(25_000, Math.max(5_000, 2_000 + words * 280));
}

const bare = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');

/** When a quote begins in the recording, or null when its words cannot be found in order. */
export function momentOf(quote: string, words: Word[]): number | null {
  const want = quote.split(/\s+/).map(bare).filter(Boolean);
  const said = words.map((w) => ({ t: bare(w.text), ms: w.startMs })).filter((w) => w.t);
  if (want.length === 0) return null;
  for (let i = 0; i + want.length <= said.length; i++) {
    if (want.every((w, n) => said[i + n]!.t === w)) return said[i]!.ms;
  }
  return null;
}

/** The address that opens the player at one moment of one answer. */
export const watchPath = (interviewId: string, turnId: string, ms = 0): string =>
  `/interviews/${interviewId}/watch?answer=${encodeURIComponent(turnId)}${ms > 0 ? `&t=${Math.round(ms)}` : ''}`;

/** Where an address like that points. An answer it does not know opens the first one, from its start. */
export function startPoint(search: string, turnIds: string[]): { at: number; ms: number } {
  const q = new URLSearchParams(search);
  const at = turnIds.indexOf(q.get('answer') ?? '');
  const t = Number(q.get('t'));
  return at < 0 ? { at: 0, ms: 0 } : { at, ms: Number.isFinite(t) && t > 0 ? t : 0 };
}
