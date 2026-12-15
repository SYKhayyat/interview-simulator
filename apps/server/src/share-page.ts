// Renders the read-only shared report as a self-contained HTML page. It is built
// only from the allow-listed SharedReport payload, so no id, strategy, cost, audio
// link or grade can appear, and every string is escaped. No scripts: the page works
// under the app's CSP (style-src 'unsafe-inline') and prints cleanly.
import type { SharedReport, SharedAnswer } from '@isim/core';

const esc = (s: unknown): string =>
  String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

const day = (iso: string): string => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso.slice(0, 10) : d.toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' });
};

function answerBlock(a: SharedAnswer): string {
  const measures = [
    a.fillerPerMinute != null ? `${a.fillerPerMinute.toFixed(1)} fillers/min` : null,
    a.wordsPerMinute != null ? `${a.wordsPerMinute} wpm` : null,
    a.wordCount != null ? `${a.wordCount} words` : null,
    a.rambling ? 'rambling' : null,
  ].filter(Boolean).join(' · ');
  const list = (title: string, text: string | null) => (text ? `<h3>${esc(title)}</h3><p>${esc(text)}</p>` : '');
  const quotes = a.quotes.length ? `<h3>You said</h3>${a.quotes.map((q) => `<blockquote>&ldquo;${esc(q)}&rdquo;</blockquote>`).join('')}` : '';
  return `<article class="answer">
    <header><span class="q">${esc(a.label)}</span> <span class="prompt">${esc(a.question)}</span>${a.score != null ? ` <span class="score">${a.score}/5</span>` : ''}</header>
    <p class="note">${esc(a.note)}</p>
    ${quotes}
    ${list('What went well', a.good)}
    ${list('What to change', a.improve)}
    ${a.say ? `<h3>Try saying it like this</h3><blockquote>&ldquo;${esc(a.say)}&rdquo;</blockquote>` : ''}
    ${measures ? `<p class="measures">${esc(measures)}</p>` : ''}
  </article>`;
}

export function renderSharePage(shared: SharedReport): string {
  const { owner, interview, report } = shared;
  const mode = interview.mode === 'interview' ? 'Interview mode' : 'Practice mode';
  const body = report ? `
    ${report.overall != null ? `<p class="overall">${report.overall} / 5</p>` : ''}
    ${report.band ? `<p class="band"><strong>${esc(report.band.label)}.</strong> ${esc(report.band.reason)}</p>` : ''}
    ${report.verdict ? `<p class="verdict">${esc(report.verdict)}</p>` : ''}
    ${report.confidence ? `<p class="confidence">Confidence: ${esc(report.confidence.level)}. ${esc(report.confidence.reason)}</p>` : ''}
    ${report.fixes.length ? `<h2>Work on these next</h2><ol>${report.fixes.map((f) => `<li>${esc(f)}</li>`).join('')}</ol>` : ''}
    ${report.sample ? `<h2>A stronger answer</h2><blockquote>${esc(report.sample)}</blockquote>` : ''}
    <h2>The answers</h2>
    ${report.answers.map(answerBlock).join('')}
  ` : `<p class="empty">This report isn't available.</p>`;

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(owner.firstName)}'s interview report</title>
<style>
  :root { color-scheme: light dark; }
  body { font: 16px/1.55 system-ui, sans-serif; margin: 0 auto; padding: 1.5rem; max-width: 46rem; color: #1a1a1a; background: #fff; }
  h1 { font-size: 1.5rem; margin: 0 0 .2rem; }
  h2 { font-size: 1.15rem; margin: 1.6rem 0 .5rem; }
  h3 { font-size: .95rem; margin: .8rem 0 .2rem; }
  .meta, .confidence, .measures { color: #555; font-size: .9rem; }
  .overall { font-size: 2rem; font-weight: 700; margin: .4rem 0; }
  .band { font-size: 1.05rem; }
  .verdict { margin: .4rem 0; }
  blockquote { margin: .3rem 0; padding: .4rem .8rem; border-left: 3px solid #bbb; background: #f6f6f6; }
  .answer { border-top: 1px solid #ddd; padding: .8rem 0; }
  .answer header { margin-bottom: .3rem; }
  .q { font-weight: 700; }
  .prompt { color: #444; }
  .score { float: right; font-weight: 700; }
  .empty { color: #555; font-style: italic; }
  footer { margin-top: 2rem; padding-top: .8rem; border-top: 1px solid #ddd; color: #666; font-size: .85rem; }
  @media print { body { padding: 0; } .score { color: #000; } a { color: inherit; text-decoration: none; } }
</style>
</head>
<body>
<header>
  <h1>${esc(owner.firstName)}'s interview report</h1>
  <p class="meta">${esc(owner.role ?? 'Interview practice')} · ${esc(day(interview.startedAt))} · ${esc(mode)}, ${interview.questions} question${interview.questions === 1 ? '' : 's'}</p>
</header>
<main>${body}</main>
<footer>Shared read-only from Interview Simulator. Your recording is never included, and this link expires.</footer>
</body>
</html>`;
}