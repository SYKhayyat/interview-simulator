import { useEffect, useState } from 'preact/hooks';
import { interviewLabel, questionCount, themeLabel } from '@isim/core/labels';
import { ROLE_LEVEL_LABELS } from '@isim/core';
import { pitchWords } from '@isim/core/prosody';
import { api, ApiError, type HistorySummary, type Interview, type ThemeTrend, type TrendPoint } from '../api.ts';
import { ErrorBox, Link, Loading } from '../components.tsx';
import { DrillTag, isDrill } from '../interview/drill.tsx';
import { dateTime, STATUS_LABEL } from '../lib/format.ts';

export function History() {
  const [list, setList] = useState<Interview[] | null>(null);
  const [summary, setSummary] = useState<HistorySummary | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState<{ id: string; action: 'hide' | 'delete' } | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);
  /** The interview just removed, offered back with Undo (AUDIT-REFRESH U8). */
  const [undo, setUndo] = useState<{ id: string } | null>(null);

  const load = () => api.history().then((r) => setList(r.interviews)).catch((e) => setError(e instanceof ApiError ? e.message : 'Could not load History.'));
  const loadSummary = () => api.historySummary().then(setSummary).catch(() => {});
  useEffect(() => { void load(); }, []);
  useEffect(() => { void loadSummary(); }, []);

  const remove = async (id: string, action: 'hide' | 'delete') => {
    setRemoving(id);
    try {
      await (action === 'hide' ? api.remove(id) : api.deletePermanently(id));
      setList((l) => l?.filter((i) => i.id !== id) ?? null);
      setConfirming(null);
      // Only a hidden interview can come back.
      setUndo(action === 'hide' ? { id } : null);
      if (action === 'delete') void loadSummary();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : action === 'hide' ? 'Could not hide it.' : 'Could not delete it.');
    } finally {
      setRemoving(null);
    }
  };

  const undoRemove = async () => {
    if (!undo) return;
    const { id } = undo;
    setUndo(null);
    try {
      await api.restore(id);
      void load();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Could not bring it back.');
    }
  };

  if (error) return <ErrorBox message={error} onRetry={() => { setError(null); void load(); }} />;
  if (!list) return <Loading />;

  return (
    <div>
      <div class="page-head">
        <div>
          <h1>History</h1>
          <p class="lead">Every interview you've done, with its report.</p>
        </div>
        <Link to="/" class="btn btn-primary">New interview</Link>
      </div>
      {summary && <Trends points={summary.points} />}
      {summary && <ThemeTrends themes={summary.themes} />}
      {undo && (
        <div class="alert" role="status">
          Hidden from your History. The team keeps its copy.{' '}
          <button class="btn-link" onClick={() => void undoRemove()}>Undo</button>{' '}
          <button class="btn-link" onClick={() => setUndo(null)}>Dismiss</button>
        </div>
      )}
      {list.length === 0 ? (
        <div class="card empty">
          <h2>No interviews yet</h2>
          <p class="muted">Your interviews and their reports will show up here. A first round takes about 10 minutes.</p>
          <Link to="/" class="btn btn-primary btn-lg">Start your first one</Link>
        </div>
      ) : (
        <ul class="hist-list" aria-label="Your interviews">
          {list.map((i) => (
            <li key={i.id} class="card hist-item">
              <div class="hist-main">
                <p class="hist-title">{i.targetRole ?? 'Behavioral interview'}{i.level && <span class="muted"> · {ROLE_LEVEL_LABELS[i.level]}</span>}{isDrill(i) && <DrillTag />}</p>
                <p class="hist-meta">
                  {dateTime(i.startedAt)} · {interviewLabel(i)}, {questionCount(i.questions)} ·{' '}
                  <span class={`status status-${i.status}`}>{STATUS_LABEL[i.status]}</span>
                </p>
              </div>
              <div class="hist-actions">
                <Link to={i.status === 'in_progress' ? `/interviews/${i.id}/live` : `/interviews/${i.id}`}
                  class={`btn btn-sm ${i.status === 'in_progress' ? 'btn-primary' : ''}`}>
                  {i.status === 'in_progress' ? 'Continue' : 'Open report'}
                </Link>
                <details class="more">
                  <summary class="btn btn-sm btn-quiet" aria-label="More actions">•••</summary>
                  <div class="more-menu">
                    <button onClick={(e) => { closeMenu(e); setConfirming({ id: i.id, action: 'hide' }); }}>Hide from my history</button>
                    <button class="danger" onClick={(e) => { closeMenu(e); setConfirming({ id: i.id, action: 'delete' }); }}>Delete permanently</button>
                  </div>
                </details>
              </div>
              {confirming?.id === i.id && (
                <div class="hist-confirm" role="alert">
                  <span class="small">
                    {confirming.action === 'hide'
                      ? 'Hide it from your History? Nothing is erased: the team keeps its copy.'
                      : "Delete the recording, transcript and report for you and the team? This can't be undone, and its questions still count toward today's limit."}
                  </span>
                  <button class={`btn btn-sm ${confirming.action === 'delete' ? 'btn-danger' : ''}`} disabled={removing === i.id}
                    onClick={() => void remove(i.id, confirming.action)}>
                    {confirming.action === 'hide' ? 'Hide it' : 'Delete forever'}
                  </button>
                  <button class="btn btn-sm" onClick={() => setConfirming(null)}>Cancel</button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      <EraseData />
    </div>
  );
}

/** Closes the "More" menu a button sits in. */
const closeMenu = (e: Event) => (e.currentTarget as HTMLElement).closest('details')?.removeAttribute('open');

/** Progress over time (idea 14): a small sparkline per measure, newest value first. */
function Trends(props: { points: TrendPoint[] }) {
  // A drill is one question asked again, so it is not a data point on these lines.
  const pts = props.points.filter((p) => !p.drill);
  if (pts.length < 2) return null;
  return (
    <div class="card trends">
      <h2>Progress over time</h2>
      <div class="trend-grid">
        <Trend label="Score" values={pts.map((p) => p.score)} format={(v) => `${v}/5`} />
        <Trend label="Fillers / min" values={pts.map((p) => p.fillerPerMinute)} format={(v) => `${v}`} />
        <Trend label="Pace (wpm)" values={pts.map((p) => p.wpm)} format={(v) => `${v}`} />
        <Trend label="Typical answer" values={pts.map((p) => p.answerLengthMs)} format={(v) => `${Math.round(v / 1000)} s`} />
        <Trend label="Voice variety" values={pts.map((p) => p.pitchRangeST)} format={(v) => pitchWords(v)} />
        <Trend label="Time to start" values={pts.map((p) => p.timeToStartMs)} format={(v) => `${(v / 1000).toFixed(1)} s`} />
      </div>
    </div>
  );
}

function Trend(props: { label: string; values: (number | null)[]; format: (v: number) => string }) {
  const last = [...props.values].reverse().find((v): v is number => typeof v === 'number') ?? null;
  return (
    <div class="trend">
      <span class="small muted">{props.label}</span>
      <span class="trend-value">{last === null ? '—' : props.format(last)}</span>
      <Spark values={props.values} />
    </div>
  );
}

/** Progress per kind of question (idea 14 with question types): a trend per theme, from two main questions up. */
function ThemeTrends(props: { themes: ThemeTrend[] }) {
  const ready = props.themes.filter((t) => t.points.length >= 2);
  if (!ready.length) return null;
  return (
    <div class="card trends">
      <h2>By kind of question</h2>
      <p class="small muted">Your score and filler words each time you were asked about a theme. Follow-ups are not counted.</p>
      <div class="trend-grid">
        {ready.flatMap((t) => [
          <Trend key={`${t.theme}-score`} label={`${themeLabel(t.theme)} (${t.points.length}) · score`} values={t.points.map((p) => p.score)} format={(v) => `${v}/5`} />,
          <Trend key={`${t.theme}-fillers`} label={`${themeLabel(t.theme)} · fillers / min`} values={t.points.map((p) => p.fillerPerMinute)} format={(v) => `${v}`} />,
        ])}
      </div>
    </div>
  );
}

function Spark(props: { values: (number | null)[] }) {
  const pts: [number, number][] = [];
  props.values.forEach((v, i) => { if (typeof v === 'number') pts.push([i, v]); });
  if (pts.length < 2) return <span class="muted small">—</span>;
  const W = 160, H = 34, pad = 3;
  const ys = pts.map((x) => x[1]);
  const min = Math.min(...ys), max = Math.max(...ys);
  const px = (i: number) => pad + (i / (props.values.length - 1 || 1)) * (W - 2 * pad);
  const py = (v: number) => (max === min ? H / 2 : H - pad - ((v - min) / (max - min)) * (H - 2 * pad));
  const d = pts.map(([i, v], k) => `${k ? 'L' : 'M'}${px(i).toFixed(1)} ${py(v).toFixed(1)}`).join(' ');
  return <svg viewBox={`0 0 ${W} ${H}`} class="spark" preserveAspectRatio="none" aria-hidden="true"><path d={d} /></svg>;
}

/** Self-serve erasure (idea 26): irreversible, so it asks for the word "erase". */
function EraseData() {
  const [confirming, setConfirming] = useState(false);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const go = async () => {
    setBusy(true);
    setErr(null);
    try {
      await api.erase(text.trim().toLowerCase());
      window.location.assign('/');
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : 'Could not erase your data.');
      setBusy(false);
    }
  };
  return (
    <section class="card danger-zone">
      <h2>Delete my data</h2>
      <p class="small muted">Removes every interview, recording and report on this account. This cannot be undone.</p>
      {!confirming ? (
        <button class="btn btn-danger" onClick={() => setConfirming(true)}>Delete all my data</button>
      ) : (
        <div class="confirm">
          <label class="small">Type <strong>erase</strong> to confirm:{' '}
            <input value={text} onInput={(e) => setText((e.target as HTMLInputElement).value)} />
          </label>
          <button class="btn btn-danger" disabled={busy || text.trim().toLowerCase() !== 'erase'} onClick={() => void go()}>
            {busy ? 'Erasing…' : 'Erase everything'}
          </button>
          <button class="btn" onClick={() => { setConfirming(false); setText(''); }}>Cancel</button>
        </div>
      )}
      {err && <p class="error-text" role="alert">{err}</p>}
    </section>
  );
}
