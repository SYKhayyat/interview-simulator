import { useEffect, useState } from 'preact/hooks';
import type { InterviewMode } from '@isim/core';
import { api, ApiError, type CohortProgress, type InstructorCohort } from '../api.ts';
import { ErrorBox, Loading } from '../components.tsx';

/** Instructor teaching screen (idea 11): cohorts, join codes, assignments and progress. */
export function Teach() {
  const [cohorts, setCohorts] = useState<InstructorCohort[] | null>(null);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = () => api.myCohorts().then((r) => setCohorts(r.cohorts)).catch((e) => setError(e instanceof ApiError ? e.message : 'Could not load your cohorts.'));
  useEffect(() => { void load(); }, []);

  const create = async () => {
    if (!name.trim()) return;
    setBusy(true); setError(null);
    try {
      await api.createCohort(name.trim());
      setName('');
      void load();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Could not create the cohort.');
    } finally {
      setBusy(false);
    }
  };

  if (error && cohorts === null) return <ErrorBox message={error} onRetry={() => { setError(null); void load(); }} />;
  if (cohorts === null) return <Loading label="Loading your cohorts…" />;

  return (
    <div>
      <div class="page-head">
        <div>
          <h1>Teaching</h1>
          <p class="lead">Create a cohort, share its join code, and set assignments. You see who has done them and what the cohort struggles with most.</p>
        </div>
      </div>
      <section class="card">
        <h2>New cohort</h2>
        <div class="stepper" style={{ display: 'flex', gap: '.4rem' }}>
          <input value={name} placeholder="Cohort name, e.g. Spring interns" maxLength={120} aria-label="Cohort name"
            onInput={(e) => setName((e.target as HTMLInputElement).value)}
            onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void create(); } }} />
          <button class="btn btn-primary" disabled={busy || !name.trim()} onClick={() => void create()}>Create</button>
        </div>
        {error && <p class="error-text small" role="alert">{error}</p>}
      </section>
      {cohorts.length === 0 ? (
        <p class="muted">You are not teaching a cohort yet. Create one above and share its join code with your students.</p>
      ) : (
        cohorts.map((c) => <CohortCard key={c.cohort.id} item={c} />)
      )}
    </div>
  );
}

function CohortCard(props: { item: InstructorCohort }) {
  const { cohort, memberCount, assignmentCount } = props.item;
  const [open, setOpen] = useState(false);
  return (
    <section class="card">
      <div class="page-head" style={{ marginBottom: 0 }}>
        <div>
          <h2 style={{ margin: 0 }}>{cohort.name}</h2>
          <p class="muted small">
            Join code <code class="join-code">{cohort.joinCode}</code> · {memberCount} student{memberCount === 1 ? '' : 's'} · {assignmentCount} assignment{assignmentCount === 1 ? '' : 's'}
          </p>
        </div>
        <button class="btn" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? 'Hide' : 'Manage'}</button>
      </div>
      {open && <CohortDetail cohortId={cohort.id} />}
    </section>
  );
}

function CohortDetail(props: { cohortId: string }) {
  const [progress, setProgress] = useState<CohortProgress | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = () => api.cohortProgress(props.cohortId).then(setProgress).catch((e) => setError(e instanceof ApiError ? e.message : 'Could not load progress.'));
  useEffect(() => { void load(); }, [props.cohortId]);

  return (
    <div style={{ marginTop: '.8rem' }}>
      <AddAssignment cohortId={props.cohortId} onDone={() => void load()} />
      {error && <ErrorBox message={error} />}
      {progress === null ? (
        <p class="muted small">Loading progress…</p>
      ) : (
        <>
          {progress.topFix && (
            <p class="small">Most common fix across the cohort: <strong>{progress.topFix.text}</strong> <span class="muted">({progress.topFix.count}×)</span></p>
          )}
          {progress.students.length === 0 ? (
            <p class="muted small">No students have joined yet.</p>
          ) : (
            <div class="table-wrap">
              <table class="table table-stack">
                <thead><tr><th>Student</th><th>Assignments</th><th>Done</th></tr></thead>
                <tbody>
                  {progress.students.map((s) => (
                    <tr key={s.id}>
                      <td data-label="Student">{s.name}</td>
                      <td data-label="Assignments">{s.assignments}</td>
                      <td data-label="Done">{s.done} of {s.assignments}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </div>
  );
}

function AddAssignment(props: { cohortId: string; onDone: () => void }) {
  const [role, setRole] = useState('');
  const [mode, setMode] = useState<InterviewMode>('practice');
  const [questions, setQuestions] = useState(3);
  const [due, setDue] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const add = async () => {
    setBusy(true); setError(null);
    try {
      await api.createAssignment(props.cohortId, {
        targetRole: role.trim() || null, mode, questions,
        dueAt: due ? new Date(`${due}T23:59:59Z`).toISOString() : null,
      });
      setRole(''); setDue('');
      props.onDone();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Could not add the assignment.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div class="field">
      <span class="field-label">Add an assignment</span>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '.4rem', alignItems: 'center' }}>
        <input value={role} placeholder="Target role (optional)" maxLength={120} aria-label="Target role"
          onInput={(e) => setRole((e.target as HTMLInputElement).value)} />
        <select value={mode} aria-label="Mode" onChange={(e) => setMode((e.target as HTMLSelectElement).value as InterviewMode)}>
          <option value="practice">Practice</option>
          <option value="interview">Interview</option>
        </select>
        <input type="number" min={1} max={10} value={questions} aria-label="Questions"
          onInput={(e) => setQuestions(Math.max(1, Math.min(10, Number((e.target as HTMLInputElement).value) || 1)))} />
        <input type="date" value={due} aria-label="Due date" onInput={(e) => setDue((e.target as HTMLInputElement).value)} />
        <button class="btn btn-sm btn-primary" disabled={busy} onClick={() => void add()}>Add</button>
      </div>
      {error && <p class="error-text small" role="alert">{error}</p>}
    </div>
  );
}