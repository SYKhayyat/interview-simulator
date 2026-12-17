// Plain-text / Markdown rendering shared by the CLI and the MCP server.
import { aggregate, formatMs, gradeWords, modeLabel, overallScore, pitchWords, questionCount, type Interview, type Measures, type Report, type Turn, turnLabels } from '@isim/core';

const secs = (ms: number | null) => (ms == null ? 'n/a' : formatMs(ms));

export function interviewLine(i: Interview): string {
  return `${i.id}  ${i.startedAt.slice(0, 16).replace('T', ' ')}  ${i.status.padEnd(11)}  ${modeLabel(i.mode).padEnd(14)}  ${questionCount(i.questions).padEnd(12)}  ${i.targetRole ?? '(no role)'}`;
}

export function measuresLine(m: Measures, fillersKnown = true): string {
  const parts = [
    `fillers ${fillersKnown ? `${m.fillerCount}${m.fillerPerMinute != null ? ` (${m.fillerPerMinute}/min)` : ''}` : 'n/a'}`,
    `length ${secs(m.answerLengthMs)}`,
    `time to start ${secs(m.timeToStartMs)}`,
    `rambling ${m.rambling.flagged ? 'yes' : 'no'}`,
    ...(m.wordsPerMinute != null ? [`${m.wordsPerMinute} wpm`] : []),
    ...(m.pauses ? [`pauses ${m.pauses.length}`] : []),
    ...(m.repeats ? [`repeats ${m.repeats.length}`] : []),
  ];
  const flags = Object.entries(m.flags).filter(([, v]) => v).map(([k]) => k);
  return parts.join(' · ') + (flags.length ? `  ⚑ ${flags.join(', ')}` : '');
}

const grade = (score: number) => `${gradeWords(score).label} (${score} / 5)`;

/** The report as Markdown: top fixes, then one section per answer. */
export function renderReport(turns: Turn[], report: Report): string {
  if (report.status === 'failed') return `Report failed: ${report.error ?? 'unknown error'}. Run it again to retry.`;
  const labels = turnLabels(turns);
  const byId = new Map(turns.map((t) => [t.id, t]));
  const overall = overallScore(report.answers);
  const how = [overall === null ? null : `**${grade(overall)}**`, report.verdict].filter(Boolean) as string[];
  const out: string[] = how.length ? ['## How you did', '', ...how, ''] : [];
  if (report.lastTime) {
    const said: Record<NonNullable<Report['lastTime']>['result'], string> = { yes: 'Yes', partly: 'Partly', not_yet: 'Not yet', no_chance: 'No chance to show it' };
    out.push(`**Did you fix that?** Last time's top fix was "${report.lastTime.fix}". This time: ${said[report.lastTime.result]}. ${report.lastTime.note}`, '');
  }
  const agg = aggregate(report.answers);
  if (agg.answers > 0) {
    out.push('## Across the interview', '');
    out.push(`- fillers ${agg.fillerCount}${agg.fillerPerMinute != null ? ` (${agg.fillerPerMinute}/min)` : ''}${agg.fillerCounts.length ? `: ${agg.fillerCounts.map(([p, n]) => `"${p}" x${n}`).join(', ')}` : ''}`);
    if (agg.medianAnswerLengthMs != null) out.push(`- typical length ${secs(agg.medianAnswerLengthMs)}`);
    if (agg.medianWpm != null) out.push(`- pace ${agg.medianWpm} wpm`);
    if (agg.pitchRangeST != null) out.push(`- voice variety: ${pitchWords(agg.pitchRangeST).toLowerCase()}`);
    if (agg.star) out.push(`- structure: S${agg.star.situation} T${agg.star.task} A${agg.star.action} R${agg.star.result} (of 3)`);
    if (agg.delivery.length) { out.push('', 'How you sounded:'); for (const d of agg.delivery) out.push(`- ${d.label}. ${d.detail} ${d.drill}`); }
    out.push('');
  }
  out.push('## Work on these next', '');
  report.fixes.forEach((f, i) => out.push(`${i + 1}. [${labels.get(f.turnId) ?? '?'}] ${f.text}${f.model && labels.has(f.model) ? ` (the way you did in ${labels.get(f.model)})` : ''}`));
  if (report.sample) {
    out.push('', `## Example of a strong answer to ${labels.get(report.sample.turnId) ?? '?'}`, '', report.sample.text);
  }
  out.push('', '## Answers');
  for (const a of report.answers) {
    const t = byId.get(a.turnId);
    out.push('', `### ${labels.get(a.turnId) ?? '?'}: ${t?.prompt ?? ''}`, '');
    if (a.score != null) out.push(`**${grade(a.score)}**`, '');
    out.push(a.note);
    for (const q of a.quotes) out.push(`> "${q}"`);
    if (a.good) out.push('', `**What went well:** ${a.good}`);
    if (a.improve) out.push('', `**What to change:** ${a.improve}`);
    if (a.say) out.push('', `**Try saying it like this:** "${a.say}"`);
    out.push('', measuresLine(a.measures));
    if (a.star) out.push(`Structure: S${a.star.situation} T${a.star.task} A${a.star.action} R${a.star.result} /3${a.star.missing.length ? ` (missing ${a.star.missing.join(', ')})` : ''}`);
    for (const d of a.signals ?? []) out.push(`Delivery: ${d.label} — ${d.detail}`);
    if (a.measures.rambling.flagged && a.measures.rambling.reason) out.push(`Rambling: ${a.measures.rambling.reason}`);
    if (t?.answer?.timedOut) out.push('(This answer hit the time limit and was submitted automatically.)');
  }
  out.push('', `_${report.analyzer} · ${report.model ?? 'no model'} · ${report.promptVersion}_`);
  return out.join('\n');
}
