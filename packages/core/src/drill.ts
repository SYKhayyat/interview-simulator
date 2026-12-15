// Comparing the attempts at one question (docs/plan/3-drill.md): arithmetic on
// stored measures, in one place, with no AI verdict anywhere.
import type { AnswerFeedback, StarElement } from './types.ts';

/** The numbers a drill compares. A measure that is missing stays null, never 0. */
export interface AttemptMeasures {
  fillerPerMinute: number | null;
  answerLengthMs: number | null;
  wordsPerMinute: number | null;
  timeToStartMs: number | null;
  /** STAR elements scored 2 or 3, out of 4. */
  starParts: number | null;
  /** The analyzer's 1–5 for how well the answer answered the question. */
  score: number | null;
}

export type DrillMetricKey = keyof AttemptMeasures;

/** better: an improvement is worth saying. neither: a change is real but neither good nor bad. */
type Better = 'lower' | 'higher' | null;

interface Metric {
  key: DrillMetricKey;
  label: string;
  better: Better;
  /** A change at or under this is no change at all. */
  tolerance: number;
}

const METRICS: Metric[] = [
  { key: 'fillerPerMinute', label: 'Fillers a minute', better: 'lower', tolerance: 0.1 },
  // A shorter answer is not always an improvement, so length has no good direction.
  { key: 'answerLengthMs', label: 'Answer length', better: null, tolerance: 1000 },
  // Pace depends on the question and the speaker, so a change is reported, not judged.
  { key: 'wordsPerMinute', label: 'Pace', better: null, tolerance: 2 },
  { key: 'timeToStartMs', label: 'Time to start', better: 'lower', tolerance: 250 },
  { key: 'starParts', label: 'STAR parts', better: 'higher', tolerance: 0 },
  { key: 'score', label: 'Score', better: 'higher', tolerance: 0.1 },
];

export type DrillDirection = 'better' | 'worse' | 'same' | 'neither';

/** One line of the comparison: the same measure on the two attempts. */
export interface DrillRow {
  key: DrillMetricKey;
  label: string;
  /** The earlier attempt of the two being compared. */
  previous: number | null;
  latest: number | null;
  /** latest − previous; null when either side was not measured. */
  change: number | null;
  /** null when there is nothing to read: a side was not measured. */
  direction: DrillDirection | null;
}

export interface DrillAttempt {
  interviewId: string;
  startedAt: string;
  /** null: no ready report yet, so nothing about this attempt was measured. */
  measures: AttemptMeasures | null;
}

export interface DrillComparison {
  /** The question, word for word, as it was asked. */
  question: string;
  /** Oldest first: the original attempt, then each later one. */
  attempts: DrillAttempt[];
  /** The opened attempt against the last measured one before it. Empty when it is the first. */
  rows: DrillRow[];
  /** Which attempts the rows compare, 1-based among `attempts`; null when there is no earlier one. */
  between: { previous: number; latest: number } | null;
}

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const STAR_ELEMENTS: StarElement[] = ['situation', 'task', 'action', 'result'];

/**
 * What one answer measured, in the shape the comparison reads. Absent on both
 * the measure and the answer level is null: a number we do not have is not 0.
 */
export function attemptMeasures(fb: AnswerFeedback | null | undefined): AttemptMeasures | null {
  if (!fb) return null;
  const m = fb.measures;
  return {
    fillerPerMinute: num(m?.fillerPerMinute),
    answerLengthMs: num(m?.answerLengthMs),
    wordsPerMinute: num(m?.wordsPerMinute),
    timeToStartMs: num(m?.timeToStartMs),
    starParts: fb.star ? STAR_ELEMENTS.filter((el) => (fb.star?.[el] ?? 0) >= 2).length : null,
    score: num(fb.score),
  };
}

/**
 * Compares one attempt (the last, unless `latest` says otherwise) with the
 * nearest earlier attempt that was measured: one that was started and quit, or
 * whose report failed, has no numbers and must not hide the ones before it. The
 * value for a missing number is null all the way through: `direction` then says
 * nothing, so a screen cannot show a change that was never measured.
 */
export function compareAttempts(attempts: DrillAttempt[], latest = attempts.length - 1): Pick<DrillComparison, 'rows' | 'between'> {
  if (latest < 1) return { rows: [], between: null };
  let earlier = latest - 1;
  while (earlier > 0 && !attempts[earlier]!.measures) earlier--;
  // None was measured: say so against the attempt just before.
  if (!attempts[earlier]!.measures) earlier = latest - 1;
  const before = attempts[earlier]!;
  const now = attempts[latest]!;
  const rows = METRICS.map((metric): DrillRow => {
    const previous = before.measures?.[metric.key] ?? null;
    const current = now.measures?.[metric.key] ?? null;
    if (previous === null || current === null) {
      return { key: metric.key, label: metric.label, previous, latest: current, change: null, direction: null };
    }
    const change = current - previous;
    return { key: metric.key, label: metric.label, previous, latest: current, change, direction: directionOf(metric, change) };
  });
  return { rows, between: { previous: earlier + 1, latest: latest + 1 } };
}

function directionOf(metric: Metric, change: number): DrillDirection {
  if (Math.abs(change) <= metric.tolerance) return 'same';
  if (!metric.better) return 'neither';
  const improved = metric.better === 'higher' ? change > 0 : change < 0;
  return improved ? 'better' : 'worse';
}

/** The neutral wording: "changed" for neither better nor worse, "not measured" for a missing number. */
export function directionWord(direction: DrillDirection | null): string {
  switch (direction) {
    case 'better': return 'better';
    case 'worse': return 'worse';
    case 'same': return 'about the same';
    case 'neither': return 'changed';
    default: return 'not measured';
  }
}
