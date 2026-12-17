// The four measures from the spec, plus pace, pauses and repeats, computed by
// rules so they are cheap, instant and testable. Only rambling needs judgement; the analyzer adds it.
import { lostBetween, lostMs, type Span } from './lost-audio.ts';
import { turnType } from './question-plan.ts';
import type { Answer, FillerHit, Measures, Turn, Word } from './types.ts';

export const THRESHOLDS = {
  fillersPerMinute: 5,
  maxTimeToStartMs: 10_000,
  /** Only extremes: length is judged by words, so a fast talker is not also "too short". */
  slowWordsPerMinute: 90,
  fastWordsPerMinute: 230,
  /** Shorter than this is too short for any question. */
  minAnswerMs: 15_000,
  /** A silence this long is listed as a pause; a longer one is flagged. */
  pauseMs: 2_000,
  longPauseMs: 5_000,
  repeats: 3,
} as const;

// Fewer timed words than this say nothing about pace.
const MIN_WORDS_FOR_PACE = 15;

// Doubled on purpose often enough ("very very", "had had", "no no").
const REPEAT_ON_PURPOSE = new Set(['very', 'really', 'so', 'no', 'had', 'that', 'many', 'long', 'bye', 'ha']);

const MULTI = ['you know', 'i mean', 'sort of', 'kind of'];
const SINGLE: Record<string, string> = {
  um: 'um', umm: 'um', ummm: 'um', uhm: 'um', hmm: 'um', mm: 'um',
  uh: 'uh', uhh: 'uh', uhhh: 'uh', er: 'uh', erm: 'um',
  basically: 'basically',
};

// "like" is a filler unless it is a verb ("I like", "would like to") or a
// comparison ("looks like", "something like"). The word before decides.
const LIKE_NOT_FILLER_BEFORE = new Set([
  'i', 'you', 'we', 'they', 'he', 'she', 'would', "i'd", "you'd", "we'd", "they'd", "he'd", "she'd",
  'do', "don't", 'did', "didn't", 'does', "doesn't", 'really', 'also', 'to', 'not', 'might', 'will',
  'feel', 'feels', 'felt', 'look', 'looks', 'looked', 'seem', 'seems', 'seemed', 'sound', 'sounds',
  'sounded', 'something', 'anything', 'nothing', 'things', 'stuff', 'more', 'less', 'much', 'people',
  'just', 'exactly', "what's", 'what', 'tastes', 'smells', 'kinda', 'sorta',
]);

interface Token {
  word: string; // lowercased, punctuation stripped
  offset: number; // index in transcript
  commaBefore: boolean;
  commaAfter: boolean;
}

export function tokenize(transcript: string): Token[] {
  const out: Token[] = [];
  const re = /[A-Za-z']+/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(transcript))) {
    const before = transcript.slice(Math.max(0, m.index - 2), m.index);
    const after = transcript.slice(m.index + m[0].length, m.index + m[0].length + 1);
    out.push({
      word: m[0].toLowerCase().replace(/^'+|'+$/g, ''),
      offset: m.index,
      commaBefore: /[,.;!?—-]\s*$/.test(before),
      commaAfter: /^[,.;!?—-]/.test(after),
    });
  }
  return out;
}

function isFillerLike(tokens: Token[], i: number): boolean {
  const t = tokens[i]!;
  const prev = tokens[i - 1];
  const next = tokens[i + 1];
  if (t.commaBefore || t.commaAfter) {
    // ", like" is nearly always filler; "I like, um" is not.
    if (t.commaBefore) return true;
    return !(prev && LIKE_NOT_FILLER_BEFORE.has(prev.word));
  }
  if (next?.word === 'to' && prev && LIKE_NOT_FILLER_BEFORE.has(prev.word)) return false;
  if (!prev) return true; // sentence-initial "Like we had..."
  return !LIKE_NOT_FILLER_BEFORE.has(prev.word);
}

/** Finds filler words and phrases. Uses word timings when given. */
export function findFillers(transcript: string, words: Word[] = []): FillerHit[] {
  const tokens = tokenize(transcript);
  const hits: FillerHit[] = [];
  const timing = alignTimings(tokens, words);
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i]!;
    const pair = i + 1 < tokens.length ? `${t.word} ${tokens[i + 1]!.word}` : '';
    let phrase: string | null = null;
    let span = 1;
    if (MULTI.includes(pair)) {
      // "kind of"/"sort of" before a noun phrase is still a hedge; count it,
      // as the spec does. "you know" at the end of "do you know" is a question.
      if (pair === 'you know' && tokens[i - 1]?.word === 'do') phrase = null;
      else if (pair === 'i mean' && tokens[i + 2]?.word === 'that') phrase = null;
      else { phrase = pair; span = 2; }
    } else if (SINGLE[t.word]) {
      phrase = SINGLE[t.word]!;
    } else if (t.word === 'like' && isFillerLike(tokens, i)) {
      phrase = 'like';
    }
    if (phrase) {
      const first = timing[i];
      const last = timing[i + span - 1];
      hits.push({ phrase, offset: t.offset, startMs: first?.startMs ?? null, endMs: last?.endMs ?? null });
      i += span - 1;
    }
  }
  return hits;
}

/** Pairs each token with the STT word at the same position, when they line up. */
function alignTimings(tokens: Token[], words: Word[]): (Word | undefined)[] {
  if (words.length === 0) return [];
  const norm = (s: string) => s.toLowerCase().replace(/[^a-z']/g, '');
  const out: (Word | undefined)[] = [];
  let w = 0;
  for (const t of tokens) {
    // Look a few words ahead to survive small tokenisation differences.
    let found: Word | undefined;
    for (let k = w; k < Math.min(words.length, w + 4); k++) {
      if (norm(words[k]!.text) === t.word) { found = words[k]; w = k + 1; break; }
    }
    out.push(found);
  }
  return out;
}

/** Silences between one word and the next. */
/** `lost`: where the recording lost the voice; a silence over one of those is not a pause. */
export function findPauses(words: Word[], lost: readonly Span[] = []): { ms: number; after: string }[] {
  const out: { ms: number; after: string }[] = [];
  for (let i = 1; i < words.length; i++) {
    const ms = Math.round(words[i]!.startMs - words[i - 1]!.endMs);
    if (ms >= THRESHOLDS.pauseMs && !lostBetween(lost, words[i - 1]!.endMs, words[i]!.startMs)) out.push({ ms, after: words.slice(Math.max(0, i - 4), i).map((w) => w.text).join(' ') });
  }
  return out;
}

export function wordsPerMinute(words: Word[]): number | null {
  if (words.length < MIN_WORDS_FOR_PACE) return null;
  const paused = findPauses(words).reduce((sum, p) => sum + p.ms, 0);
  const talking = words[words.length - 1]!.endMs - words[0]!.startMs - paused;
  return talking > 0 ? Math.round(words.length / (talking / 60_000)) : null;
}

/** Stumbles: a word or pair of words said again immediately, within a sentence. */
export function findRepeats(transcript: string): string[] {
  const tokens = tokenize(transcript);
  // Only spaces, commas or dashes may separate the two copies.
  const adjacent = (a: Token, b: Token) => /^[\s,—-]*$/.test(transcript.slice(a.offset + a.word.length, b.offset));
  const out: string[] = [];
  for (let i = 0; i < tokens.length; i++) {
    for (const size of [2, 1]) {
      // "and and and" is one word over and over, not a doubled pair.
      if (size === 2 && tokens[i]!.word === tokens[i + 1]?.word) continue;
      const run = tokens.slice(i, i + size * 2);
      if (run.length < size * 2) continue;
      const first = run.slice(0, size).map((t) => t.word);
      if (first.join(' ') !== run.slice(size).map((t) => t.word).join(' ')) continue;
      if (!run.every((t, k) => k === 0 || adjacent(run[k - 1]!, t))) continue;
      // Doubled fillers are already counted as fillers.
      if (first.every((w) => SINGLE[w] || w === 'like')) continue;
      // "had had" can be meant; "that that that" cannot.
      const third = tokens[i + 2]?.word === first[0] || tokens[i - 1]?.word === first[0];
      if (size === 1 && REPEAT_ON_PURPOSE.has(first[0]!) && !third) continue;
      out.push(first.join(' '));
      i += size - 1;
      break;
    }
  }
  return out;
}

export interface MeasureOptions {
  /**
   * Shortest answer worth flagging, in ms; THRESHOLDS.minAnswerMs by default.
   * null turns the floor off: the closing question, where one sentence is enough.
   */
  floorMs?: number | null;
}

/**
 * Measures one answered turn. The closing turn has no shortest length, from
 * the rules or from the model: one short question to the interviewer is a
 * full answer.
 */
export function measureTurn(t: Turn, rambling?: Measures['rambling'], expected?: Measures['expectedLength']): Measures {
  if (turnType(t) !== 'closing') return measureAnswer(t.answer!, rambling, expected);
  return measureAnswer(t.answer!, rambling, expected ? { ...expected, minWords: null, minMs: null } : expected, { floorMs: null });
}

export function measureAnswer(
  answer: Pick<Answer, 'transcript' | 'words' | 'answerLengthMs' | 'timeToStartMs' | 'lostAudio'>,
  rambling: Measures['rambling'] = { flagged: false, quote: null, reason: null },
  /** How long this question calls for. Without it, only the 15-second floor applies. */
  expected: Measures['expectedLength'] = null,
  opts: MeasureOptions = {},
): Measures {
  const fillers = findFillers(answer.transcript, answer.words);
  const lengthMs = answer.answerLengthMs;
  const perMin = lengthMs && lengthMs > 0 ? fillers.length / (lengthMs / 60_000) : null;
  const wpm = wordsPerMinute(answer.words);
  // Lost audio is not the candidate's silence: no pause or slow start is put on them for it.
  const lost = answer.lostAudio ?? [];
  const pauses = answer.words.length > 0
    ? findPauses(answer.words, lost) : null;
  const startLost = answer.timeToStartMs !== null && lostBetween(lost, 0, answer.timeToStartMs);
  const repeats = findRepeats(answer.transcript);
  const wordCount = answer.words.length || tokenize(answer.transcript).length;
  const e = expected;
  // The flat floor is for when nothing better is known: a word target for this question replaces it,
  // so a fast speaker who said enough in 14 s is not called short.
  const floor = opts.floorMs !== undefined ? opts.floorMs : e?.minWords != null ? null : THRESHOLDS.minAnswerMs;
  const tooShort = (floor !== null && lengthMs !== null && lengthMs < floor)
    || (e?.minWords != null && wordCount < e.minWords)
    || (lengthMs !== null && e?.minMs != null && lengthMs < e.minMs);
  const tooLong = (e?.maxWords != null && wordCount > e.maxWords)
    || (lengthMs !== null && e?.maxMs != null && lengthMs > e.maxMs);
  return {
    wordsPerMinute: wpm,
    pauses,
    repeats,
    fillerCount: fillers.length,
    fillerPerMinute: perMin === null ? null : Math.round(perMin * 10) / 10,
    fillers,
    answerLengthMs: lengthMs,
    wordCount,
    expectedLength: expected,
    timeToStartMs: answer.timeToStartMs,
    rambling,
    ...(lost.length ? { lostAudioMs: lostMs(lost) } : {}),
    flags: {
      fillers: perMin !== null && perMin > THRESHOLDS.fillersPerMinute,
      tooShort,
      tooLong,
      slowStart: !startLost && answer.timeToStartMs !== null && answer.timeToStartMs > THRESHOLDS.maxTimeToStartMs,
      rambling: rambling.flagged,
      tooFast: wpm !== null && wpm > THRESHOLDS.fastWordsPerMinute,
      tooSlow: wpm !== null && wpm < THRESHOLDS.slowWordsPerMinute,
      longPause: !!pauses?.some((p) => p.ms >= THRESHOLDS.longPauseMs),
      repeats: repeats.length >= THRESHOLDS.repeats,
    },
  };
}

/**
 * Derives time to start and answer length from word timings. The recording
 * starts when the question finishes, so the first word's start is the time
 * to start, and Done answering is the end of the recording.
 */
export function timingFromWords(words: Word[], recordingMs: number | null): {
  timeToStartMs: number | null;
  answerLengthMs: number | null;
} {
  const first = words[0];
  if (!first) return { timeToStartMs: null, answerLengthMs: null };
  const end = recordingMs ?? words[words.length - 1]!.endMs;
  return { timeToStartMs: Math.round(first.startMs), answerLengthMs: Math.max(0, Math.round(end - first.startMs)) };
}

/** Normalises text for "is this quote really in the transcript" checks. */
export function normalizeForQuote(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9' ]+/g, ' ').replace(/\s+/g, ' ').trim();
}

export function quoteAppearsIn(quote: string, transcript: string): boolean {
  const q = normalizeForQuote(quote);
  return q.length > 0 && normalizeForQuote(transcript).includes(q);
}

/** How many measured problems an answer carries (ideas 11 and 15). */
export function flagCount(m: Measures): number {
  const f = m.flags;
  return [f.fillers, f.tooShort, f.tooLong, f.slowStart, f.rambling, f.tooFast, f.tooSlow, f.longPause, f.repeats]
    .reduce((n, v) => n + (v ? 1 : 0), 0);
}

/** m:ss, the one clock format the app, the analyzer and the CLI share. */
export function formatMs(ms: number | null | undefined): string {
  if (ms == null || !Number.isFinite(ms)) return '—';
  const s = Math.max(0, Math.round(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}
