// Answer it again (docs/plan/3-drill.md): one question, word for word, and the
// numbers between attempts. The arithmetic comes from the server (packages/core),
// so nothing here judges an answer.
import { useEffect, useState } from 'preact/hooks';
import { directionWord, type DrillComparison, type DrillRow } from '@isim/core/drill';
import { api, ApiError } from '../api.ts';
import { Link } from '../components.tsx';
import { plot } from '../lib/chart.ts';
import { dateTime, duration } from '../lib/format.ts';
import { navigate } from '../router.ts';
import { markStartedHere } from '../screens/live.tsx';

/** A one-question run that repeats an earlier question. */
export const isDrill = (i: { drillInterviewId?: string | null; drillTurnId?: string | null }): boolean => !!i.drillTurnId;

/** The label History puts beside a drill's name. */
export function DrillTag() {
  return <span class="drill-tag" title="One question, asked again">Drill</span>;
}

/**
 * Starts the drill and goes straight to the live screen, which does the usual
 * microphone check. A refusal (the daily limit, a source that is gone) is said
 * here instead of navigating into nothing.
 */
export function AnswerAgain(props: { interviewId: string; turnId: string; small?: boolean; label?: string }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const go = async () => {
    setBusy(true);
    setErr(null);
    try {
      const r = await api.start({ targetRole: '', mode: 'practice', questions: 1, drillOf: { interviewId: props.interviewId, turnId: props.turnId } });
      if ('dev' in r) throw new ApiError(0, 'dev', 'That started dev mode instead of a drill. Try again from the report.');
      // The click is the browser's speech permission, and the live screen already has the question.
      markStartedHere({ interview: r.interview, turn: r.turn });
      navigate(`/interviews/${r.interview.id}/live`);
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : 'Could not start that question again.');
      setBusy(false);
    }
  };
  return (
    <span class="answer-again">
      <button class={`btn ${props.small ? 'btn-sm' : ''}`} disabled={busy} onClick={() => void go()}>
        {busy ? 'Opening…' : (props.label ?? 'Answer it again')}
      </button>
      {err && <span class="error-text small" role="alert">{err}</span>}
    </span>
  );
}

/**
 * The comparison a drill's report opens with: this attempt against the last
 * measured one before it, then every earlier attempt at the same question. A number the
 * server does not have reads "not measured"; nothing is shown as 0.
 */
export function DrillComparisonCard(props: { interviewId: string }) {
  const [comparison, setComparison] = useState<DrillComparison | null | 'loading'>('loading');
  useEffect(() => {
    let live = true;
    api.drillComparison(props.interviewId)
      .then((r) => live && setComparison(r.comparison))
      .catch(() => live && setComparison(null));
    return () => { live = false; };
  }, [props.interviewId]);

  if (comparison === 'loading' || comparison === null) return null;
  const { attempts, rows, between, question } = comparison;
  return (
    <section class="card drill-compare" aria-labelledby="drill-heading">
      <h2 id="drill-heading">Answer it again</h2>
      <p class="drill-question">“{question}”</p>
      {between ? (
        <>
          <p class="small muted">
            Attempt {between.latest} ({dateTime(attempts[between.latest - 1]?.startedAt)}) against attempt {between.previous} ({dateTime(attempts[between.previous - 1]?.startedAt)}).
          </p>
          <table class="drill-table">
            <thead>
              <tr>
                <th scope="col">Measure</th>
                <th scope="col">Attempt {between.previous}</th>
                <th scope="col">Attempt {between.latest}</th>
                <th scope="col">Change</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.key}>
                  <th scope="row">{row.label}</th>
                  <td>{value(row, row.previous)}</td>
                  <td>{value(row, row.latest)}</td>
                  <td class={`drill-change drill-${row.direction ?? 'unmeasured'}`}>{changeText(row)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {/* The same rows as two points each: a line is read faster than a column of arrows. */}
          <div class="drill-chart">
            {rows.filter((row) => row.previous !== null && row.latest !== null).map((row) => {
              const p = plot([row.previous, row.latest], { width: 160, height: 44, padX: 8, padY: 6 });
              return p ? (
                <figure key={row.key}>
                  <figcaption>{row.label}</figcaption>
                  <svg viewBox="0 0 160 44" role="img" aria-label={`${row.label}: ${value(row, row.previous)} before, ${value(row, row.latest)} now`}>
                    <path d={p.path} />
                    {p.points.map((pt) => <circle key={pt.index} cx={pt.x} cy={pt.y} r={4} />)}
                  </svg>
                  <span class={`small drill-${row.direction ?? 'unmeasured'}`}>{value(row, row.previous)} → {value(row, row.latest)}</span>
                </figure>
              ) : null;
            })}
          </div>
        </>
      ) : (
        <p class="small muted">There is no earlier attempt to compare yet.</p>
      )}
      <details class="drill-earlier">
        <summary class="small">Every attempt at this question ({attempts.length})</summary>
        <ol class="drill-attempts">
          {attempts.map((a, i) => (
            <li key={a.interviewId}>
              <span class="small">Attempt {i + 1} · {dateTime(a.startedAt)} · {a.measures?.score != null ? `score ${a.measures.score}/5` : 'not measured yet'}</span>{' '}
              {a.interviewId === props.interviewId ? <span class="muted small">this one</span> : <Link to={`/interviews/${a.interviewId}`} class="small">open</Link>}
            </li>
          ))}
        </ol>
      </details>
    </section>
  );
}

/** A measure, in its own units; a missing number says so. */
function value(row: DrillRow, v: number | null): string {
  if (v === null) return 'not measured';
  switch (row.key) {
    case 'answerLengthMs':
    case 'timeToStartMs':
      return duration(v);
    case 'fillerPerMinute':
      return String(Math.round(v * 10) / 10);
    case 'wordsPerMinute':
      return `${Math.round(v)} wpm`;
    case 'starParts':
      return `${v} of 4`;
    case 'score':
      return `${v} / 5`;
  }
}

/** The word for the change: better, worse, or the neutral one where neither is true. */
function changeText(row: DrillRow): string {
  if (row.direction === null) return 'not measured';
  const word = directionWord(row.direction);
  if (row.direction !== 'better' && row.direction !== 'worse') return word;
  const by = Math.abs(row.change ?? 0);
  // "by 1", not "by 1 / 5": the scale is already in the two columns beside it.
  const bare = row.key === 'score' || row.key === 'starParts';
  return `${word} by ${bare ? Math.round(by * 10) / 10 : value(row, by)}`;
}
