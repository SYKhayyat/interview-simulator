// Whole-interview measures (idea 2): habits across every answer, not nine flags per answer.
// Pure over the report's own AnswerFeedback[], so it also works on reports saved before now.
import { interviewDelivery } from './delivery.ts';
import { meanStar } from './star.ts';
import type { AnswerFeedback, InterviewAggregate } from './types.ts';

const nums = (xs: (number | null | undefined)[]): number[] => xs.filter((x): x is number => typeof x === 'number');

function middle(xs: number[]): number | null {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
}
function median(xs: number[]): number | null {
  const v = middle(xs);
  return v === null ? null : Math.round(v);
}
/** To one decimal: a voice range of 1.6 semitones must not be rounded up to 2, where "flat" ends. */
function median1(xs: number[]): number | null {
  const v = middle(xs);
  return v === null ? null : Math.round(v * 10) / 10;
}

export function aggregate(answers: AnswerFeedback[]): InterviewAggregate {
  const lengths = nums(answers.map((a) => a.measures.answerLengthMs));
  const fpms = nums(answers.map((a) => a.measures.fillerPerMinute));
  const wpms = nums(answers.map((a) => a.measures.wordsPerMinute));
  const starts = nums(answers.map((a) => a.measures.timeToStartMs));
  const pitch = nums(answers.map((a) => a.pitchRangeST));

  const totalFillers = answers.reduce((n, a) => n + a.measures.fillerCount, 0);
  const talkMs = lengths.reduce((n, x) => n + x, 0);
  const pauses = answers.reduce((n, a) => n + (a.measures.pauses?.length ?? 0), 0);
  const longest = answers.reduce((n, a) => Math.max(n, ...(a.measures.pauses ?? []).map((p) => p.ms)), 0);
  const repeats = answers.reduce((n, a) => n + (a.measures.repeats?.length ?? 0), 0);

  const flagged: Record<string, number> = {};
  for (const a of answers) {
    for (const [k, v] of Object.entries(a.measures.flags)) if (v) flagged[k] = (flagged[k] ?? 0) + 1;
  }

  const counts = new Map<string, number>();
  for (const a of answers) for (const f of a.measures.fillers) counts.set(f.phrase, (counts.get(f.phrase) ?? 0) + 1);
  const fillerCounts: [string, number][] = [...counts].sort((x, y) => y[1] - x[1]).slice(0, 5);

  const fillerPerMinute = talkMs > 0
    ? Math.round((totalFillers / (talkMs / 60_000)) * 10) / 10
    : fpms.length ? Math.round((fpms.reduce((x, y) => x + y, 0) / fpms.length) * 10) / 10 : null;

  return {
    answers: answers.length,
    fillerCount: totalFillers,
    fillerPerMinute,
    fillerCounts,
    medianAnswerLengthMs: median(lengths),
    medianWpm: median(wpms),
    wpmRange: wpms.length ? [Math.min(...wpms), Math.max(...wpms)] : null,
    medianTimeToStartMs: median(starts),
    pauses,
    longestPauseMs: longest || null,
    repeats,
    pitchRangeST: median1(pitch),
    flagged,
    star: meanStar(answers.map((a) => a.star ?? null)),
    delivery: interviewDelivery(answers),
  };
}
