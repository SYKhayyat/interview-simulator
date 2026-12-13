import type { Account, Interview } from './types.ts';

export interface TeamRow {
  interview: Interview;
  owner: Pick<Account, 'id' | 'email' | 'name'>;
  rating: number | null;
  /** null = no AI call of this interview has a logged cost. */
  costUsd: number | null;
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
