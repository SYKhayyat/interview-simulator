// Plain-text / Markdown rendering shared by the CLI and the MCP server.
import { type Interview, type Measures, type Report, type Turn, turnLabels } from '@isim/core';

const secs = (ms: number | null) => (ms == null ? 'n/a' : `${Math.round(ms / 1000)}s`);

export function interviewLine(i: Interview): string {
  return `${i.id}  ${i.startedAt.slice(0, 16).replace('T', ' ')}  ${i.status.padEnd(11)}  ${i.length.padEnd(8)}  ${i.targetRole ?? '(no role)'}`;
}

export function measuresLine(m: Measures, fillersKnown = true): string {
  const parts = [
    `fillers ${fillersKnown ? `${m.fillerCount}${m.fillerPerMinute != null ? ` (${m.fillerPerMinute}/min)` : ''}` : 'n/a'}`,
    `length ${secs(m.answerLengthMs)}`,
    `time to start ${secs(m.timeToStartMs)}`,
    `rambling ${m.rambling.flagged ? 'yes' : 'no'}`,
  ];
  const flags = Object.entries(m.flags).filter(([, v]) => v).map(([k]) => k);
  return parts.join(' · ') + (flags.length ? `  ⚑ ${flags.join(', ')}` : '');
}

/** The report as Markdown: top fixes, then one section per answer. */
export function renderReport(turns: Turn[], report: Report): string {
  if (report.status === 'failed') return `Report failed: ${report.error ?? 'unknown error'}. Run it again to retry.`;
  const labels = turnLabels(turns);
  const byId = new Map(turns.map((t) => [t.id, t]));
  const out: string[] = ['## Top fixes', ''];
  report.fixes.forEach((f, i) => out.push(`${i + 1}. [${labels.get(f.turnId) ?? '?'}] ${f.text}`));
  out.push('', '## Answers');
  for (const a of report.answers) {
    const t = byId.get(a.turnId);
    out.push('', `### ${labels.get(a.turnId) ?? '?'}: ${t?.prompt ?? ''}`, '', a.note);
    for (const q of a.quotes) out.push(`> "${q}"`);
    out.push('', measuresLine(a.measures));
    if (a.measures.rambling.flagged && a.measures.rambling.reason) out.push(`Rambling: ${a.measures.rambling.reason}`);
    if (t?.answer?.timedOut) out.push('(This answer hit the 3:00 limit and was submitted automatically.)');
  }
  out.push('', `_${report.analyzer} · ${report.model ?? 'no model'} · ${report.promptVersion}_`);
  return out.join('\n');
}
