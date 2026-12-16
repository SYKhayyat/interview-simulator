// The page a share link opens: the report as plain HTML, with no scripts. It is
// built only from SharedReport, and every string is escaped.
import type { SharedAnswer, SharedReport } from '@isim/core';

const esc = (s: unknown): string =>
  String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

const day = (iso: string): string =>
  new Date(iso).toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric', timeZone: 'America/New_York' });

const quote = (s: string): string => `<blockquote>&ldquo;${esc(s)}&rdquo;</blockquote>`;
const part = (title: string, html: string): string => (html ? `<h3>${title}</h3>${html}` : '');
const para = (s: string | null): string => (s ? `<p>${esc(s)}</p>` : '');

const SKILL_SAYS = { shown: 'Shown', asked: "Asked about, but it didn't come through", not_asked: 'It never came up' } as const;

/**
 * The answers as a line, drawn as plain SVG so the page still needs no scripts:
 * one line per figure, left to right in the order the answers were given. It is
 * the same picture the app shows, at a size a narrow page can hold.
 */
function series(answers: SharedAnswer[], keepsFillers: boolean): string {
  const lines: { label: string; values: (number | null)[]; unit: string }[] = [
    // A transcriber that removes fillers would chart a flat zero, which reads as praise.
    ...(keepsFillers ? [{ label: 'Filler words a minute', values: answers.map((a) => a.fillerPerMinute), unit: 'a minute' }] : []),
    { label: 'Words a minute', values: answers.map((a) => a.wordsPerMinute), unit: 'wpm' },
  ].filter((l) => l.values.filter((v) => typeof v === 'number').length >= 2);
  if (answers.length < 2 || lines.length === 0) return '';
  const W = 460, H = 70, pad = 6;
  const drawn = lines.map((l) => {
    const present = l.values.filter((v): v is number => typeof v === 'number');
    const min = Math.min(...present), max = Math.max(...present);
    const x = (i: number) => pad + (i / Math.max(1, l.values.length - 1)) * (W - 2 * pad);
    const y = (v: number) => (max === min ? H / 2 : H - pad - ((v - min) / (max - min)) * (H - 2 * pad));
    const dots = l.values.map((v, i) => (v === null ? '' : `<circle cx="${x(i).toFixed(1)}" cy="${y(v).toFixed(1)}" r="3.5" />`)).join('');
    const path = l.values.map((v, i) => (v === null ? '' : `${i && l.values[i - 1] !== null ? 'L' : 'M'}${x(i).toFixed(1)} ${y(v).toFixed(1)}`)).join(' ');
    const last = present[present.length - 1]!;
    return `<figure><figcaption>${esc(l.label)}: ${esc(String(last))} ${esc(l.unit)}</figcaption>
      <svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(l.label)} for each answer"><path d="${path}" />${dots}</svg></figure>`;
  }).join('');
  return `<h2>Answer by answer</h2><div class="series">${drawn}</div>`;
}

function answer(a: SharedAnswer, keepsFillers: boolean): string {
  const numbers = [
    a.wordCount != null ? `${a.wordCount} words` : '',
    a.wordsPerMinute != null ? `${a.wordsPerMinute} words a minute` : '',
    keepsFillers && a.fillerCount > 0 ? `${a.fillerCount} filler word${a.fillerCount === 1 ? '' : 's'}` : '',
    a.rambling ? 'rambled' : '',
  ].filter(Boolean).join(' · ');
  return `<article>
    <p class="q">${a.score != null ? `<span class="score">${a.score} / 5</span>` : ''}<strong>${esc(a.label)}</strong> ${esc(a.question)}</p>
    ${para(a.note)}
    ${part('In their words', a.quotes.map(quote).join(''))}
    ${part('What went well', para(a.good))}
    ${part('What to change', para(a.improve))}
    ${part('A way to say it', a.say ? quote(a.say) : '')}
    ${numbers ? `<p class="muted">${esc(numbers)}</p>` : ''}
  </article>`;
}

function page(title: string, body: string): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<style>
  body { font: 16px/1.55 system-ui, sans-serif; margin: 0 auto; padding: 1.5rem; max-width: 46rem; color: #1a1a1a; background: #fff; overflow-wrap: anywhere; }
  h1 { font-size: 1.5rem; margin: 0 0 .2rem; }
  h2 { font-size: 1.15rem; margin: 1.6rem 0 .5rem; }
  h3 { font-size: .95rem; margin: .8rem 0 .2rem; }
  p { margin: .4rem 0; }
  .muted { color: #555; font-size: .9rem; }
  .overall { font-size: 2rem; font-weight: 700; }
  blockquote { margin: .3rem 0; padding: .4rem .8rem; border-left: 3px solid #bbb; background: #f6f6f6; }
  article { border-top: 1px solid #ddd; padding: .8rem 0; }
  .score { float: right; font-weight: 700; margin-left: 1rem; }
  .series { display: grid; gap: .8rem; }
  .series figure { margin: 0; }
  .series figcaption { font-size: .85rem; color: #555; }
  .series svg { width: 100%; height: auto; }
  .series path { fill: none; stroke: #2563eb; stroke-width: 2; vector-effect: non-scaling-stroke; }
  .series circle { fill: #fff; stroke: #2563eb; stroke-width: 2; }
  footer { margin-top: 2rem; padding-top: .8rem; border-top: 1px solid #ddd; }
  @media print { body { padding: 0; } h2, h3 { break-after: avoid; } blockquote { break-inside: avoid; } }
</style>
</head>
<body>
${body}
</body>
</html>`;
}

export function renderSharePage(shared: SharedReport, keepsFillers: boolean): string {
  const { owner, interview, report: r } = shared;
  const title = `${owner.firstName}'s interview report`;
  const about = [owner.role, day(interview.startedAt), interview.kind, `${interview.questions} question${interview.questions === 1 ? '' : 's'}`].filter(Boolean).join(' · ');
  const body = !r ? '<p>This report is not ready yet.</p>' : `
    ${r.overall != null ? `<p class="overall">${r.overall} / 5</p>` : ''}
    ${r.band ? `<p><strong>${esc(r.band.label)}.</strong> ${esc(r.band.reason)}</p>` : ''}
    ${para(r.verdict)}
    ${r.confidence ? `<p class="muted">Confidence: ${esc(r.confidence.level)}. ${esc(r.confidence.reason)}</p>` : ''}
    ${r.skills.length ? `<h2>What the job asks for</h2><ul>${r.skills.map((s) =>
      `<li><strong>${esc(s.name)}</strong>: ${SKILL_SAYS[s.status]}${s.label ? ` (${esc(s.label)})` : ''}${s.quote ? quote(s.quote) : ''}</li>`).join('')}</ul>` : ''}
    ${r.fixes.length ? `<h2>What to work on next</h2><ol>${r.fixes.map((f) => `<li><strong>${esc(f.label)}</strong> ${esc(f.text)}</li>`).join('')}</ol>` : ''}
    ${r.sample ? `<h2>Example of a strong answer to ${esc(r.sample.label)}</h2>${quote(r.sample.text)}` : ''}
    ${series(r.answers, keepsFillers)}
    <h2>The answers</h2>
    ${r.answers.map((a) => answer(a, keepsFillers)).join('')}`;
  return page(title, `<header><h1>${esc(title)}</h1><p class="muted">${esc(about)}</p></header>
<main>${body}</main>
<footer class="muted">A read-only copy from Interview Simulator. The recording is not included, and this link stops working after a while.</footer>`);
}

/** What a reader gets instead of a report: a plain sentence, not an error code. */
export const renderShareProblem = (message: string): string =>
  page('Interview report', `<main><h1>Interview report</h1><p>${esc(message)}</p></main>`);
