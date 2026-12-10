// Offline eval: rerun the configured analyzer over exported traces (JSONL from
// /api/team/export or `isim export`) and score it against what was stored:
//   - quotes that really occur in the transcript (hallucination check),
//   - rambling flags vs. team grades (people's labels) when there are any,
//   - rambling/filler agreement with the stored report,
//   - cost and time per interview.
// Change a prompt or a model, run this over the same file, compare.
import { type AnalyzerStrategy, latestReport, type Trace, type Turn } from '@isim/core';

export interface EvalRow {
  interviewId: string;
  answers: number;
  quotes: number;
  quotesVerified: number;
  ramblingFlags: number;
  /** Turns where a team member labelled rambling, and how many the analyzer matched. */
  humanLabels: number;
  humanAgree: number;
  /** Turns where the stored report and the new one agree on the rambling flag. */
  storedAgree: number;
  storedCompared: number;
  fixes: number;
  ms: number;
  costUsd: number;
  error: string | null;
}

const norm = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}' ]+/gu, ' ').replace(/\s+/g, ' ').trim();

export function parseTraces(jsonl: string): Trace[] {
  return jsonl.split('\n').filter((l) => l.trim()).map((l, i) => {
    try { return JSON.parse(l) as Trace; } catch { throw new Error(`Line ${i + 1} is not valid JSON.`); }
  });
}

export async function evaluate(traces: Trace[], analyzer: AnalyzerStrategy, onRow?: (r: EvalRow) => void): Promise<EvalRow[]> {
  const rows: EvalRow[] = [];
  for (const t of traces) {
    const turns: Turn[] = t.turns.filter((x) => x.answer);
    const row: EvalRow = {
      interviewId: t.interview.id, answers: turns.length, quotes: 0, quotesVerified: 0, ramblingFlags: 0,
      humanLabels: 0, humanAgree: 0, storedAgree: 0, storedCompared: 0, fixes: 0, ms: 0, costUsd: 0, error: null,
    };
    if (turns.length === 0) continue;
    const started = Date.now();
    try {
      const draft = await analyzer.analyze({ interview: t.interview, turns });
      row.ms = Date.now() - started;
      row.fixes = draft.fixes.length;
      // The same "latest" the app shows (AUDIT 3.2); only a ready one has answers to compare.
      const latest = latestReport(t.reports);
      const stored = latest?.status === 'ready' ? latest : null;
      const human = new Map<string, boolean>();
      for (const g of t.grades) {
        if (g.source === 'team' && g.metric === 'rambling' && g.target.kind === 'turn' && g.score != null) human.set(g.target.turnId, g.score > 0);
      }
      for (const a of draft.answers) {
        const transcript = norm(turns.find((x) => x.id === a.turnId)?.answer?.transcript ?? '');
        row.quotes += a.quotes.length;
        row.quotesVerified += a.quotes.filter((q) => norm(q) && transcript.includes(norm(q))).length;
        const flagged = a.measures.rambling.flagged;
        if (flagged) row.ramblingFlags++;
        if (human.has(a.turnId)) { row.humanLabels++; if (human.get(a.turnId) === flagged) row.humanAgree++; }
        const before = stored?.answers.find((x) => x.turnId === a.turnId);
        if (before) { row.storedCompared++; if (before.measures.rambling.flagged === flagged) row.storedAgree++; }
      }
    } catch (e) {
      row.ms = Date.now() - started;
      row.error = e instanceof Error ? e.message : String(e);
    }
    // The trace carries its own AI calls; the local repository does not hold exported interviews (AUDIT 3.1).
    row.costUsd = t.aiCalls.reduce((s, c) => s + (c.costUsd ?? 0), 0);
    rows.push(row);
    onRow?.(row);
  }
  return rows;
}

export function summarize(rows: EvalRow[]) {
  const sum = (k: keyof EvalRow) => rows.reduce((s, r) => s + (Number(r[k]) || 0), 0);
  const pct = (a: number, b: number) => (b ? `${Math.round((a / b) * 100)}%` : 'n/a');
  return {
    interviews: rows.length,
    failed: rows.filter((r) => r.error).length,
    answers: sum('answers'),
    quotesVerified: pct(sum('quotesVerified'), sum('quotes')),
    ramblingFlagRate: pct(sum('ramblingFlags'), sum('answers')),
    agreeWithTeamLabels: pct(sum('humanAgree'), sum('humanLabels')),
    teamLabels: sum('humanLabels'),
    agreeWithStoredReport: pct(sum('storedAgree'), sum('storedCompared')),
    avgMs: rows.length ? Math.round(sum('ms') / rows.length) : 0,
    totalCostUsd: Number(sum('costUsd').toFixed(5)),
  };
}
