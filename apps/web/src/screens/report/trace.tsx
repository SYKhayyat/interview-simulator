// Team view extras: every AI call with cost and timing, and the client timeline.
import { useEffect, useRef, useState } from 'preact/hooks';
import { turnLabels } from '@isim/core/labels';
import { api, ApiError, type Grade, type Trace } from '../../api.ts';
import { ErrorBox, Loading } from '../../components.tsx';
import { dateTime, usd } from '../../lib/format.ts';

export function TracePanel(props: { id: string }) {
  const [trace, setTrace] = useState<Trace | null>(null);
  const [error, setError] = useState<string | null>(null);
  const ref = useRef<HTMLDetailsElement>(null);
  useEffect(() => { api.trace(props.id).then(setTrace).catch((e) => setError(e instanceof ApiError ? e.message : 'Could not load the trace.')); }, [props.id]);
  if (error) return <ErrorBox message={error} />;
  if (!trace) return <Loading label="Loading AI call log…" />;
  const total = trace.aiCalls.reduce((s, c) => s + (c.costUsd ?? 0), 0);
  return (
    <section class="card trace">
      <h2>Team: trace</h2>
      <p class="muted small">
        Owner {trace.owner.name} ({trace.owner.email}) · {trace.aiCalls.length} AI calls · {usd(total)} ·
        strategies {trace.interview.strategies.interviewer} / {trace.interview.strategies.stt} / {trace.interview.strategies.analyzer ?? '—'} ·{' '}
        <a href={`/api/team/interviews/${trace.interview.id}/trace`} target="_blank" rel="noopener">raw JSON</a>
      </p>
      <div class="table-wrap">
        <table class="table">
          <thead><tr><th>Step</th><th>Model</th><th>Prompt</th><th>Time</th><th>Cost</th><th>Result</th></tr></thead>
          <tbody>
            {trace.aiCalls.map((c) => (
              <tr key={c.id} class={c.error ? 'row-error' : ''}>
                <td>{c.step}</td><td>{c.provider}/{c.model}</td><td>{c.promptVersion ?? '—'}</td>
                <td>{(c.ms / 1000).toFixed(1)} s</td><td>{usd(c.costUsd)}</td>
                <td>
                  <details><summary>{c.error ? `Error: ${c.error.slice(0, 60)}` : 'OK'}</summary>
                    <pre class="pre"><b>Input</b>{'\n'}{c.input}{'\n\n'}<b>Output</b>{'\n'}{c.output}</pre>
                  </details>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <TeamGrades trace={trace} onSaved={(g) => setTrace((t) => (t ? { ...t, grades: [...t.grades, g] } : t))} />
      <details ref={ref} class="events">
        <summary>Timeline ({trace.events.length} events)</summary>
        <ul class="small">
          {trace.events.map((e) => <li key={e.id}><code>{new Date(e.at).toLocaleTimeString()}</code> {e.type}</li>)}
        </ul>
      </details>
    </section>
  );
}

/** The team's own grades: rambling and quality per answer, quality for the whole interview. */
function TeamGrades(props: { trace: Trace; onSaved: (g: Grade) => void }) {
  const { trace } = props;
  const labels = turnLabels(trace.turns);
  const team = trace.grades.filter((g) => g.source === 'team');
  return (
    <div class="team-grades">
      <h3>Team grades</h3>
      <p class="muted small">The newest grade counts. The offline eval compares the analyzer's rambling flags with yours.</p>
      {trace.turns.filter((t) => t.answer).map((t) => (
        <GradeForm key={t.id} id={trace.interview.id} label={labels.get(t.id)!} title={t.prompt} target={{ kind: 'turn', turnId: t.id }} rambling
          grades={team.filter((g) => g.target.kind === 'turn' && g.target.turnId === t.id)} onSaved={props.onSaved} />
      ))}
      <GradeForm id={trace.interview.id} label="Whole interview" target={{ kind: 'interview' }}
        grades={team.filter((g) => g.target.kind === 'interview')} onSaved={props.onSaved} />
    </div>
  );
}

function GradeForm(props: {
  id: string; label: string; title?: string; target: Grade['target']; rambling?: boolean; grades: Grade[]; onSaved: (g: Grade) => void;
}) {
  const [rambling, setRambling] = useState('');
  const [quality, setQuality] = useState('');
  const [comment, setComment] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const value = (e: Event) => (e.target as HTMLInputElement | HTMLSelectElement).value;

  const save = async () => {
    setBusy(true);
    setErr(null);
    const note = comment.trim() || undefined;
    try {
      const send = async (metric: string, score?: number, text?: string) =>
        props.onSaved((await api.grade(props.id, { target: props.target, metric, score, comment: text })).grade);
      if (rambling) { await send('rambling', Number(rambling)); setRambling(''); }
      if (quality || note) { await send('quality', quality ? Number(quality) : undefined, note); setQuality(''); setComment(''); }
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : 'Could not save the grade.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <fieldset class="field">
      <legend title={props.title}>{props.label}</legend>
      {props.rambling && (
        <label class="small">Rambling{' '}
          <select value={rambling} onChange={(e) => setRambling(value(e))}>
            <option value="">—</option><option value="1">Yes</option><option value="0">No</option>
          </select>
        </label>
      )}{' '}
      <label class="small">Quality{' '}
        <select value={quality} onChange={(e) => setQuality(value(e))}>
          <option value="">—</option>
          {[1, 2, 3, 4, 5].map((n) => <option key={n} value={n}>{n}</option>)}
        </select>
      </label>{' '}
      <input type="text" aria-label={`Comment on ${props.label}`} placeholder="Comment (optional)" maxLength={2000} value={comment} onInput={(e) => setComment(value(e))} />{' '}
      <button class="btn btn-sm" disabled={busy || !(rambling || quality || comment.trim())} onClick={() => void save()}>
        {busy ? 'Saving…' : 'Save grade'}
      </button>
      {props.grades.length > 0 && (
        <ul class="small muted">
          {props.grades.map((g) => (
            <li key={g.id}>
              {dateTime(g.createdAt)}: {g.metric} {g.metric === 'rambling' ? (g.score ? 'yes' : 'no') : g.score ?? ''}{g.comment ? ` — ${g.comment}` : ''}
            </li>
          ))}
        </ul>
      )}
      {err && <p class="error-text" role="alert">{err}</p>}
    </fieldset>
  );
}
