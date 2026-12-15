import { useEffect, useState } from 'preact/hooks';
import { modeLabel, questionCount } from '@isim/core/labels';
import { api, ApiError, type OpenAssignment } from '../api.ts';
import { dateTime } from '../lib/format.ts';
import { navigate } from '../router.ts';
import { useSession } from '../session.ts';
import { markStartedHere } from './live.tsx';

/** Open assignments for the cohorts a student joined, plus a box to join one (idea 11). */
export function OpenAssignments() {
  const { refresh } = useSession();
  const [list, setList] = useState<OpenAssignment[] | null>(null);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [joined, setJoined] = useState<string | null>(null);

  const load = () => api.openAssignments().then((r) => setList(r.assignments)).catch(() => setList([]));
  useEffect(() => { void load(); }, []);

  const start = async (a: OpenAssignment) => {
    setBusy(true); setError(null);
    try {
      const r = await api.start({ assignmentId: a.id });
      if ('interview' in r) {
        markStartedHere({ interview: r.interview, turn: r.turn });
        void refresh();
        navigate(`/interviews/${r.interview.id}/live`);
      }
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Could not start the assignment.');
      setBusy(false);
    }
  };

  const join = async () => {
    if (!code.trim()) return;
    setBusy(true); setError(null); setJoined(null);
    try {
      const r = await api.joinCohort(code.trim());
      setJoined(`${r.cohort.name}. ${r.instructorName} will see your work.`);
      setCode('');
      void load();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Could not join the cohort.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <section class="card">
      <h2>Your assignments</h2>
      {list === null ? (
        <p class="muted small">Loading…</p>
      ) : list.length === 0 ? (
        <p class="muted small">No open assignments yet. If your instructor gave you a join code, enter it below.</p>
      ) : (
        <ul class="hist-list" aria-label="Open assignments">
          {list.map((a) => (
            <li key={a.id} class="card hist-item">
              <div class="hist-main">
                <p class="hist-title">{a.targetRole ?? 'Behavioral interview'}</p>
                <p class="hist-meta">
                  {a.cohortName} · {modeLabel(a.mode)}, {questionCount(a.questions)}
                  {a.dueAt && <> · due {dateTime(a.dueAt)}</>}
                  {a.started && <> · started</>}
                </p>
              </div>
              <div class="hist-actions">
                <button class="btn btn-sm btn-primary" disabled={busy} onClick={() => void start(a)}>
                  {a.started ? 'Start another' : 'Start'}
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
      <div class="field" style={{ marginTop: '.8rem' }}>
        <label class="field-label" for="join-code">Join a cohort with a code</label>
        <div style={{ display: 'flex', gap: '.4rem' }}>
          <input id="join-code" value={code} placeholder="e.g. K7M2QP9X" maxLength={12}
            onInput={(e) => setCode((e.target as HTMLInputElement).value)}
            onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void join(); } }} />
          <button class="btn" disabled={busy || !code.trim()} onClick={() => void join()}>Join</button>
        </div>
        {joined && <p class="ok small" role="status">Joined {joined}</p>}
      </div>
      {error && <p class="error-text small" role="alert">{error}</p>}
    </section>
  );
}