// Eval screen (admins only). One row per analysis of an interview: the
// report the user saw, plus every rerun. Columns are the answers (A1, A2…).
// Rows group by interview (reruns share its id) or by commit (a snapshot).
import { useEffect, useMemo, useState } from 'preact/hooks';
import { boardQuality } from '@isim/core';
import { api, ApiError, type EvalBoard, type EvalInterview, type EvalRun, type RerunKind } from '../api.ts';
import { ErrorBox, Link, Loading } from '../components.tsx';
import { dateTime, usd } from '../lib/format.ts';
import { UserFeedbackCard } from './talk-back-feedback.tsx';

type GroupBy = 'interview' | 'commit';

const commitOf = (r: EvalRun) => (r.commit ? `${r.commit}${r.dirty ? '+dirty' : ''}` : 'unknown commit');
const avg = (xs: (number | null | undefined)[]) => {
  const n = xs.filter((x): x is number => typeof x === 'number');
  return n.length ? n.reduce((a, b) => a + b, 0) / n.length : null;
};
const fmt = (x: number | null) => (x == null ? '—' : Number.isInteger(x) ? String(x) : x.toFixed(1));
const errorText = (e: unknown, fallback: string) => (e instanceof ApiError ? e.message : fallback);

export function EvalScreen() {
  const [board, setBoard] = useState<EvalBoard | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [group, setGroup] = useState<GroupBy>('interview');
  const [open, setOpen] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [moreError, setMoreError] = useState<string | null>(null);

  useEffect(() => {
    api.evalBoard().then(setBoard).catch((e) => setError(errorText(e, 'Could not load evals.')));
  }, []);

  const byId = useMemo(() => new Map(board?.interviews.map((i) => [i.interview.id, i]) ?? []), [board]);
  const groups = useMemo(() => {
    if (!board) return [];
    const m = new Map<string, EvalRun[]>();
    const key = (r: EvalRun) => (group === 'commit' ? commitOf(r) : r.interviewId);
    for (const r of board.runs) if (byId.has(r.interviewId)) m.set(key(r), [...(m.get(key(r)) ?? []), r]);
    // Newest group first; rows inside a group oldest first.
    return [...m.entries()].sort((a, b) => b[1].at(-1)!.createdAt.localeCompare(a[1].at(-1)!.createdAt));
  }, [board, byId, group]);
  const width = Math.max(1, ...(board?.interviews.map((i) => i.turns.length) ?? [1]));

  /** Replaces a row (or adds rows) without reloading the board. */
  const put = (...rows: EvalRun[]) => setBoard((b) => {
    if (!b) return b;
    const runs = [...b.runs];
    for (const r of rows) {
      // A graded original is stored under the same id, so it replaces in place.
      const k = runs.findIndex((x) => x.id === r.id);
      if (k >= 0) runs[k] = r; else runs.push(r);
    }
    return { ...b, runs };
  });

  const loadOlder = async (offset: number) => {
    setLoadingMore(true);
    setMoreError(null);
    try {
      const page = await api.evalBoard(offset);
      setBoard((b) => {
        if (!b) return page;
        // A new interview since the first page shifts the offsets, so drop repeats.
        const seen = new Set([...b.interviews.map((i) => i.interview.id), ...b.runs.map((r) => r.id)]);
        return {
          ...b,
          interviews: [...b.interviews, ...page.interviews.filter((i) => !seen.has(i.interview.id))],
          runs: [...b.runs, ...page.runs.filter((r) => !seen.has(r.id))],
          nextOffset: page.nextOffset,
        };
      });
    } catch (e) {
      setMoreError(errorText(e, 'Could not load older interviews.'));
    } finally {
      setLoadingMore(false);
    }
  };

  if (error) return <ErrorBox message={error} />;
  if (!board) return <Loading />;
  const s = board.setup;

  return (
    <div class="eval">
      <div class="page-head">
        <h1>Evals</h1>
      </div>
      <p class="muted">
        Reruns use commit <code>{s.build.commit ?? 'unknown'}{s.build.dirty ? '+dirty' : ''}</code>
        {' · '}transcriber {s.stt ?? '—'}{' · '}transcript analyzer {s.transcript ?? 'none'}
        {' · '}audio analyzer {s.audio ?? 'none (set EVAL_AUDIO_PROVIDER=gemini)'}{' · '}judge {s.judge ?? 'none'}
      </p>
      <div class="filters">
        <label>Group by{' '}
          <select value={group} onChange={(e) => setGroup((e.target as HTMLSelectElement).value as GroupBy)}>
            <option value="interview">Interview (reruns together)</option>
            <option value="commit">Commit (snapshot)</option>
          </select>
        </label>
        <span class="muted small">Per answer: <strong>J</strong> = judge score, <strong>H</strong> = your score (1–5). Select a row for detail.</span>
      </div>

      <QualityHeader board={board} />
      <UserFeedbackCard interviews={board.interviews} />

      {groups.length === 0 && <div class="card"><p>No finished interviews to evaluate yet.</p></div>}
      {groups.map(([key, runs]) => (
        <section class="card table-wrap eval-group" key={key}>
          <GroupHead group={group} keyName={key} runs={runs} iv={byId.get(runs[0]!.interviewId)!} />
          <table class="table eval-table">
            <thead>
              <tr>
                {group === 'commit' && <th>Interview</th>}
                <th>Kind</th><th>When</th><th>Commit</th><th>Analyzer</th><th>Verdict</th>
                <th title="Judge score, 1–5">Judge</th><th title="Human score, 1–5">Human</th><th>Cost</th>
                {Array.from({ length: width }, (_, k) => <th key={k}>A{k + 1}</th>)}
              </tr>
            </thead>
            <tbody>
              {runs.map((r) => {
                const iv = byId.get(r.interviewId)!;
                return [
                  <Row key={r.id} run={r} iv={iv} width={width} showInterview={group === 'commit'}
                    open={open === r.id} onToggle={() => setOpen(open === r.id ? null : r.id)} />,
                  open === r.id && (
                    <tr key={`${r.id}:detail`} class="eval-detail">
                      <td colSpan={9 + width + (group === 'commit' ? 1 : 0)}>
                        <Detail run={r} iv={iv} setup={s} onChange={put} />
                      </td>
                    </tr>
                  ),
                ];
              })}
            </tbody>
          </table>
        </section>
      ))}
      {moreError && <p class="eval-fail" role="alert">{moreError}</p>}
      {board.nextOffset !== null && (
        <button class="btn" disabled={loadingMore} onClick={() => void loadOlder(board.nextOffset!)}>
          {loadingMore ? 'Loading…' : 'Load older interviews'}
        </button>
      )}
    </div>
  );
}

function GroupHead(props: { group: GroupBy; keyName: string; runs: EvalRun[]; iv: EvalInterview }) {
  const judge = avg(props.runs.map((r) => r.judge?.score));
  const human = avg(props.runs.map((r) => r.review?.overall));
  if (props.group === 'commit') {
    return (
      <h2 class="eval-group-head">
        <code>{props.keyName}</code>
        <span class="muted"> · {props.runs.length} rows · judge avg {fmt(judge)} · human avg {fmt(human)}</span>
      </h2>
    );
  }
  const { interview, owner } = props.iv;
  return (
    <h2 class="eval-group-head">
      <Link to={`/interviews/${interview.id}`}>{interview.targetRole || 'Interview'}</Link>
      <span class="muted"> · {owner.name} ({owner.role}) · {dateTime(interview.startedAt)} · {interview.status} · <code>{interview.id.slice(0, 8)}</code></span>
    </h2>
  );
}

function Row(props: { run: EvalRun; iv: EvalInterview; width: number; showInterview: boolean; open: boolean; onToggle: () => void }) {
  const r = props.run;
  const notes = new Map(r.report?.answers.map((a) => [a.turnId, a]) ?? []);
  const judged = new Map(r.judge?.answers.map((a) => [a.turnId, a]) ?? []);
  return (
    <tr class={`eval-row${props.open ? ' is-open' : ''}${r.status === 'failed' ? ' is-failed' : ''}`}
      tabIndex={0} aria-expanded={props.open} onClick={props.onToggle}
      onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); props.onToggle(); } }}>
      {props.showInterview && <td>{props.iv.interview.targetRole || '—'} <span class="muted">{props.iv.owner.name}</span></td>}
      <td><span class={`eval-kind eval-kind-${r.kind}`}>{r.kind}</span>{r.warnings.length > 0 && <span title={r.warnings.join('\n')}> ⚠</span>}</td>
      <td>{dateTime(r.createdAt)}</td>
      <td><code>{r.commit ?? '—'}</code>{r.dirty && <span class="muted">+dirty</span>}</td>
      <td title={`${r.analyzer} · ${r.promptVersion} · stt ${r.stt ?? '—'}`}>{r.analyzer}</td>
      <td class="eval-verdict">{r.status === 'failed' ? <span class="eval-fail">failed: {r.error}</span> : r.report?.verdict ?? '—'}</td>
      <td>{fmt(r.judge?.score ?? null)}</td>
      <td>{fmt(r.review?.overall ?? null)}</td>
      <td>{usd(r.costUsd)}</td>
      {Array.from({ length: props.width }, (_, k) => {
        const t = props.iv.turns[k];
        if (!t) return <td key={k} />;
        const n = notes.get(t.id), j = judged.get(t.id), h = r.review?.answers[t.id];
        return (
          <td key={k} class="eval-cell" title={`${t.prompt}\n\n${n?.note ?? ''}`}>
            <span class="eval-scores">J {fmt(j?.score ?? null)} · H {fmt(h ?? null)}</span>
            <span class="eval-note">{n?.note ?? '—'}</span>
          </td>
        );
      })}
    </tr>
  );
}

function Detail(props: { run: EvalRun; iv: EvalInterview; setup: EvalBoard['setup']; onChange: (...r: EvalRun[]) => void }) {
  const r = props.run;
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [notes, setNotes] = useState(r.notes);
  const [kinds, setKinds] = useState<Record<RerunKind, boolean>>({ transcript: true, audio: !!props.setup.audio });

  const act = async (what: string, fn: () => Promise<void>) => {
    setBusy(what); setErr(null);
    try { await fn(); } catch (e) { setErr(errorText(e, `${what} failed.`)); } finally { setBusy(null); }
  };
  const score = (overall: number | null, answers: Record<string, number | null>) =>
    act('Saving', async () => props.onChange((await api.evalUpdate(r.id, { review: { overall, answers } })).run));
  const review = { overall: r.review?.overall ?? null, answers: r.review?.answers ?? {} };
  const packet = new Map(r.packet?.answers.map((a) => [a.turnId, a]) ?? []);
  const notesBy = new Map(r.report?.answers.map((a) => [a.turnId, a]) ?? []);
  const judged = new Map(r.judge?.answers.map((a) => [a.turnId, a]) ?? []);
  const fixes = r.report?.fixes ?? [];
  const chosen = (Object.keys(kinds) as RerunKind[]).filter((k) => kinds[k]);

  return (
    <div class="eval-detail-body">
      <div class="eval-actions">
        <span>Rerun with</span>
        <label><input type="checkbox" checked={kinds.transcript} disabled={!props.setup.transcript}
          onChange={(e) => setKinds({ ...kinds, transcript: (e.target as HTMLInputElement).checked })} /> transcript analyzer</label>
        <label><input type="checkbox" checked={kinds.audio} disabled={!props.setup.audio}
          onChange={(e) => setKinds({ ...kinds, audio: (e.target as HTMLInputElement).checked })} /> audio analyzer</label>
        <button class="btn btn-primary" disabled={!!busy || chosen.length === 0}
          onClick={() => act('Rerun', async () => props.onChange(...(await api.evalRerun(r.interviewId, chosen)).runs))}>
          {busy === 'Rerun' ? 'Rerunning… (up to a few minutes)' : 'Rerun'}
        </button>
        <button class="btn" disabled={!!busy || !props.setup.judge || !r.report}
          onClick={() => act('Judge', async () => props.onChange((await api.evalJudge(r.id)).run))}>
          {busy === 'Judge' ? 'Judging…' : r.judge ? 'Judge again' : 'Judge'}
        </button>
        <label>Your overall score <ScoreSelect value={review.overall} onChange={(v) => void score(v, review.answers)} /></label>
      </div>
      {err && <p class="eval-fail" role="alert">{err}</p>}
      {r.warnings.length > 0 && <ul class="eval-warnings">{r.warnings.map((w) => <li key={w}>{w}</li>)}</ul>}
      {r.judge && (
        <p><strong>Judge ({r.judge.judge}):</strong> {fmt(r.judge.score)} — {r.judge.comment}
          <br /><strong>Interviewer:</strong> {fmt(r.judge.interviewer.score)} — {r.judge.interviewer.comment}</p>
      )}
      {r.report?.sample && <p><strong>Sample answer:</strong> {r.report.sample.text}</p>}

      <table class="plot-table eval-answers">
        <thead><tr><th>Answer</th><th>Question and transcript</th><th>Feedback</th><th>Judge</th><th>You</th></tr></thead>
        <tbody>
          {props.iv.turns.map((t) => {
            const p = packet.get(t.id), n = notesBy.get(t.id), j = judged.get(t.id);
            const fix = fixes.filter((f) => f.turnId === t.id);
            return (
              <tr key={t.id}>
                <td>{t.label}<br /><span class="muted">{t.kind}</span></td>
                <td>
                  <strong>{t.prompt}</strong>
                  <p>{p?.transcript ?? '—'}</p>
                  {p && (
                    <p class="muted">
                      {p.measured.wordsPerMinute ?? '—'} wpm · {p.measured.fillerCount} fillers
                      {p.prosody?.pitchRange != null && ` · pitch range ${p.prosody.pitchRange.toFixed(1)} st`}
                      {p.measured.flags.length > 0 && ` · ${p.measured.flags.join(', ')}`}
                    </p>
                  )}
                </td>
                <td>
                  <p>{n?.note ?? '—'}</p>
                  {n?.quotes.map((q) => <blockquote key={q}>{q}</blockquote>)}
                  {n?.delivery && <p><strong>Delivery:</strong> {n.delivery}</p>}
                  {fix.map((f) => <p key={f.text}><strong>Fix:</strong> {f.text}</p>)}
                </td>
                <td>{j ? <>{fmt(j.score)} — {j.comment}</> : '—'}</td>
                <td><ScoreSelect value={review.answers[t.id] ?? null} onChange={(v) => void score(review.overall, { ...review.answers, [t.id]: v })} /></td>
              </tr>
            );
          })}
        </tbody>
      </table>

      <label class="eval-notes">Notes
        <textarea rows={3} value={notes} onInput={(e) => setNotes((e.target as HTMLTextAreaElement).value)} />
      </label>
      <button class="btn" disabled={!!busy || notes === r.notes}
        onClick={() => act('Saving', async () => props.onChange((await api.evalUpdate(r.id, { notes })).run))}>Save notes</button>
      {r.review && <span class="muted"> Scored by {r.review.by}, {dateTime(r.review.at)}</span>}
      <p class="muted">{r.analyzer} · {r.promptVersion} · model {r.model ?? '—'} · stt {r.stt ?? '—'}{r.ms != null && ` · ${(r.ms / 1000).toFixed(1)} s`} · <code>{r.id}</code></p>
    </div>
  );
}

function ScoreSelect(props: { value: number | null; onChange: (v: number | null) => void }) {
  return (
    <select value={props.value ?? ''} onClick={(e) => e.stopPropagation()}
      onChange={(e) => { const v = (e.target as HTMLSelectElement).value; props.onChange(v ? Number(v) : null); }}>
      <option value="">—</option>
      {[1, 2, 3, 4, 5].map((n) => <option key={n} value={n}>{n}</option>)}
    </select>
  );
}

/** Report quality at a glance (idea 18): agreement, quote grounding, per-analyzer rollup. */
function QualityHeader(props: { board: EvalBoard }) {
  const q = boardQuality(props.board);
  if (q.runs === 0) return null;
  const pct = (n: number | null) => (n === null ? '—' : `${n}%`);
  return (
    <section class="card quality">
      <h2>Report quality</h2>
      {props.board.nextOffset !== null && <p class="small muted">Over the interviews loaded so far.</p>}
      <div class="quality-grid">
        <div class="stat"><span class="muted small">Runs</span><b>{q.runs}</b></div>
        <div class="stat"><span class="muted small">Judge avg</span><b>{q.judgeAvg ?? '—'}/5</b></div>
        <div class="stat"><span class="muted small">Human avg</span><b>{q.humanAvg ?? '—'}/5</b></div>
        <div class="stat"><span class="muted small">Judge↔human within 1</span><b>{pct(q.agreementPct)}</b></div>
        <div class="stat"><span class="muted small">Quotes grounded</span><b>{pct(q.groundingPct)}</b></div>
      </div>
      {q.byAnalyzer.length > 1 && (q.recommended ? (
        <p class="small muted">
          Recommended: <code>{q.recommended.analyzer}</code>, best {q.recommended.by} score on the same {q.recommended.interviews} interviews. Set it as ANALYZER/REPORT_MODEL.
        </p>
      ) : (
        <p class="small muted">No recommendation yet: it takes two analyzers scored on the same 3 or more interviews, with one ahead.</p>
      ))}
      {q.byAnalyzer.length > 1 && (
        <table class="table small">
          <thead><tr><th>Analyzer</th><th>Runs</th><th>Judge</th><th>Human</th></tr></thead>
          <tbody>
            {q.byAnalyzer.map((a) => (
              <tr key={a.analyzer}><td><code>{a.analyzer}</code></td><td>{a.runs}</td><td>{a.judgeAvg ?? '—'}</td><td>{a.humanAvg ?? '—'}</td></tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}
