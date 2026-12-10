// The four measures from the spec, computed by rules so they are cheap,
// instant and testable. Only rambling needs judgement; the analyzer adds it.
import type { Answer, FillerHit, Measures, Word } from './types.ts';

export const THRESHOLDS = {
  fillersPerMinute: 5,
  minAnswerMs: 30_000,
  maxAnswerMs: 120_000,
  maxTimeToStartMs: 10_000,
} as const;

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

export function measureAnswer(
  answer: Pick<Answer, 'transcript' | 'words' | 'answerLengthMs' | 'timeToStartMs'>,
  rambling: Measures['rambling'] = { flagged: false, quote: null, reason: null },
): Measures {
  const fillers = findFillers(answer.transcript, answer.words);
  const lengthMs = answer.answerLengthMs;
  const perMin = lengthMs && lengthMs > 0 ? fillers.length / (lengthMs / 60_000) : null;
  return {
    fillerCount: fillers.length,
    fillerPerMinute: perMin === null ? null : Math.round(perMin * 10) / 10,
    fillers,
    answerLengthMs: lengthMs,
    timeToStartMs: answer.timeToStartMs,
    rambling,
    flags: {
      fillers: perMin !== null && perMin > THRESHOLDS.fillersPerMinute,
      tooShort: lengthMs !== null && lengthMs < THRESHOLDS.minAnswerMs,
      tooLong: lengthMs !== null && lengthMs > THRESHOLDS.maxAnswerMs,
      slowStart: answer.timeToStartMs !== null && answer.timeToStartMs > THRESHOLDS.maxTimeToStartMs,
      rambling: rambling.flagged,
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

/** m:ss, the one clock format the app, the analyzer and the CLI share. */
export function formatMs(ms: number | null | undefined): string {
  if (ms == null || !Number.isFinite(ms)) return '—';
  const s = Math.max(0, Math.round(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}
