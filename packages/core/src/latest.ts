import type { Report } from './types.ts';

/**
 * The report to show: the newest; at the same instant a ready one beats a
 * failed one, and otherwise the later in the list wins. The one definition,
 * used by the app and the evaluator alike (AUDIT 3.2).
 */
export function latestReport(reports: Report[]): Report | null {
  let best: Report | null = null;
  for (const r of reports) {
    const c = best ? r.createdAt.localeCompare(best.createdAt) : 1;
    if (c > 0 || (c === 0 && (r.status === 'ready' || best!.status !== 'ready'))) best = r;
  }
  return best;
}
