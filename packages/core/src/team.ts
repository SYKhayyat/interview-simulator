import { aggregate } from './aggregate.ts';
import { latestReport } from './latest.ts';
import type { Account, Interview, Report } from './types.ts';

export interface TeamRow {
  interview: Interview;
  owner: Pick<Account, 'id' | 'email' | 'name'>;
  rating: number | null;
  /** null = no AI call of this interview has a logged cost. */
  costUsd: number | null;
  /** The interview's own figures, from its latest ready report: the cohort charts read these. */
  metrics: TeamMetrics | null;
}

/** One interview as a point in the team's charts. Every field is a median or a mean over its answers. */
export interface TeamMetrics {
  score: number | null;
  fillerPerMinute: number | null;
  wpm: number | null;
  pitchRangeST: number | null;
}

export interface TeamSummary {
  started: number;
  completed: number;
  failed: number;
  endedEarly: number;
  averageRating: number | null;
  averageCostUsd: number | null;
  /** How many interviews each average was taken over, so a small sample cannot read as a trend. */
  rated: number;
  costed: number;
}

/** The team view's headline numbers, from rows already loaded (no second fetch). */
/** The figures one interview contributes to a cohort chart, or null without a ready report. */
export function teamMetrics(reports: Report[]): TeamMetrics | null {
  const report = latestReport(reports);
  const answers = report?.status === 'ready' ? report.answers : [];
  if (!answers.length) return null;
  const a = aggregate(answers);
  const scores = answers.map((x) => x.score).filter((x): x is number => typeof x === 'number');
  return {
    score: scores.length ? Math.round((scores.reduce((x, y) => x + y, 0) / scores.length) * 10) / 10 : null,
    fillerPerMinute: a.fillerPerMinute,
    wpm: a.medianWpm,
    pitchRangeST: a.pitchRangeST,
  };
}

export function summarizeTeam(rows: TeamRow[]): TeamSummary {
  const avg = (xs: number[]) => (xs.length ? Math.round((xs.reduce((a, b) => a + b, 0) / xs.length) * 100) / 100 : null);
  const count = (s: Interview['status']) => rows.filter((r) => r.interview.status === s).length;
  return {
    started: rows.length,
    completed: count('completed'),
    failed: count('failed'),
    endedEarly: count('ended_early'),
    averageRating: avg(rows.flatMap((r) => (r.rating === null ? [] : [r.rating]))),
    averageCostUsd: avg(rows.flatMap((r) => (r.costUsd === null ? [] : [r.costUsd]))),
    rated: rows.filter((r) => r.rating !== null).length,
    costed: rows.filter((r) => r.costUsd !== null).length,
  };
}
