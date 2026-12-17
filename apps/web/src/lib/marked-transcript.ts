// The marked transcript (idea 12): the answer's words with their timings, so
// playback can light up the current word, a click can start from any word, and
// long silences can be written in place. Pure text-and-timings work, checked
// without a browser.
import { findFillers, quoteAppearsIn } from '@isim/core';
import type { Measures, Word } from '@isim/core';

/** A silence this long is written into the transcript where it happened. */
export const SILENCE_MS = 2000;

export interface MarkedToken {
  /** As in the transcript, spaces included; whitespace tokens are passed through. */
  text: string;
  /** False for the whitespace between words. */
  word: boolean;
  startMs: number | null;
  endMs: number | null;
  filler: boolean;
  /** Part of a quote the report rests on. */
  quote: boolean;
  /** Part of the stretch the report called rambling. */
  ramble: boolean;
  /** A silence of SILENCE_MS or more right after this word, for "[4.5 sec pause]". */
  silenceAfterMs: number | null;
}

const bare = (s: string) => s.toLowerCase().replace(/[^a-z0-9']+/gi, '');

/** Splits the transcript into word and whitespace tokens, keeping every character. */
function splitTokens(transcript: string): { text: string; word: boolean; at: number }[] {
  const out: { text: string; word: boolean; at: number }[] = [];
  const re = /\S+|\s+/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(transcript))) out.push({ text: m[0], word: !/^\s/.test(m[0]), at: m.index });
  return out;
}

/**
 * Pairs each transcript token with the STT word at the same position. The two
 * can disagree (punctuation, an inserted "[inaudible]"), so a small lookahead
 * resyncs, the same way the core's measure alignment does.
 */
function alignTokens(tokens: { text: string; word: boolean; at: number }[], words: Word[]): (Word | undefined)[] {
  const out: (Word | undefined)[] = new Array(tokens.length).fill(undefined);
  let w = 0;
  for (let i = 0; i < tokens.length; i++) {
    if (!tokens[i]!.word) continue;
    const t = bare(tokens[i]!.text);
    if (!t) continue;
    // Look a few words ahead to survive small differences.
    let found = -1;
    for (let k = 0; k < 3 && w + k < words.length; k++) {
      if (bare(words[w + k]!.text) === t) { found = w + k; break; }
    }
    if (found < 0) continue;
    out[i] = words[found]!;
    w = found + 1;
  }
  return out;
}

/** Where a phrase's words run in the token list, or null when they are not there in order. */
function findWordRun(tokens: { text: string; word: boolean }[], phrase: string): { from: number; to: number } | null {
  const want = phrase.split(/\s+/).map(bare).filter(Boolean);
  if (!want.length) return null;
  const said = tokens.map((t, i) => ({ t: bare(t.text), i })).filter((x) => x.t);
  for (let i = 0; i + want.length <= said.length; i++) {
    if (want.every((w, n) => said[i + n]!.t === w)) return { from: said[i]!.i, to: said[i + want.length - 1]!.i + 1 };
  }
  return null;
}

/**
 * Marks each token: its timings (when the STT words line up), whether it is a
 * filler, part of a quoted or rambling stretch, and whether a long silence
 * follows it. Quotes that are not really in the transcript are dropped, the
 * same way the report drops unverified quotes.
 */
export function markedTokens(transcript: string, words: Word[], m?: Measures, quotes: string[] = []): MarkedToken[] {
  const tokens = splitTokens(transcript);
  const aligned = alignTokens(tokens, words);

  const markAt = new Map<number, 'filler' | 'quote' | 'ramble'>();
  if (m) {
    for (const f of findFillers(transcript, words)) markAt.set(f.offset, 'filler');
    const mark = (phrase: string, kind: 'quote' | 'ramble') => {
      const run = findWordRun(tokens, phrase);
      if (run) for (let i = run.from; i < run.to; i++) if (!markAt.has(tokens[i]!.at)) markAt.set(tokens[i]!.at, kind);
    };
    for (const q of quotes) if (quoteAppearsIn(q, transcript)) mark(q, 'quote');
    if (m.rambling.quote && quoteAppearsIn(m.rambling.quote, transcript)) mark(m.rambling.quote, 'ramble');
  }

  return tokens.map((t, i) => {
    const w = aligned[i];
    let silenceAfterMs: number | null = null;
    if (w) {
      const next = aligned.slice(i + 1).find((x) => !!x);
      if (next && next.startMs - w.endMs >= SILENCE_MS) silenceAfterMs = next.startMs - w.endMs;
    }
    const mark = markAt.get(t.at);
    return {
      text: t.text, word: t.word,
      startMs: w?.startMs ?? null, endMs: w?.endMs ?? null,
      filler: mark === 'filler', quote: mark === 'quote', ramble: mark === 'ramble',
      silenceAfterMs,
    };
  });
}

/** The word being spoken at `ms`, or null between words and before the first. */
export function wordAtMs(tokens: MarkedToken[], ms: number): MarkedToken | null {
  let best: MarkedToken | null = null;
  for (const t of tokens) {
    if (!t.word || t.startMs == null) continue;
    if (t.startMs <= ms && (t.endMs == null || ms <= t.endMs)) return t;
    if (t.startMs <= ms) best = t;
  }
  return best;
}
