import { useEffect, useMemo, useState } from 'preact/hooks';
import type { InterviewStatus } from '@isim/core';
import { interviewLabel, questionCount } from '@isim/core/labels';
import { api, ApiError, summarizeTeam, type TeamRow } from '../api.ts';
import { ErrorBox, Link, Loading, Tile } from '../components.tsx';
import { dateTime, STATUS_LABEL, usd } from '../lib/format.ts';
import { byInterview, FeedbackCell, useUserFeedback } from './talk-back-feedback.tsx';
import { CohortChart } from './team-cohort.tsx';

type Filter = 'all' | InterviewStatus | 'deleted';

export function Team() {
  const [rows, setRows] = useState<TeamRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<Filter>('all');
  const [q, setQ] = useState('');
  // Read-only: their own scores and what they answered back (talk-back).
  const feedback = byInterview(useUserFeedback() ?? []);

  useEffect(() => {
    api.teamRows()
      .then((r) => setRows(r.rows))
      .catch((e) => setError(e instanceof ApiError ? e.message : 'Could not load Team view.'));
  }, []);

  const shown = useMemo(() => (rows ?? []).filter((r) =>
    (filter === 'all' || (filter === 'deleted' ? r.interview.deletedByUser : r.interview.status === filter))
    && (!q || `${r.owner.name} ${r.owner.email} ${r.interview.targetRole ?? ''}`.toLowerCase().includes(q.toLowerCase())),
  ), [rows, filter, q]);

  const sum = useMemo(() => (rows ? summarizeTeam(rows) : null), [rows]);

  if (error) return <ErrorBox message={error} />;
  if (!rows || !sum) return <Loading />;

  return (
    <div>
      <div class="page-head">
        <h1>Team view</h1>
        <a class="btn btn-primary" href={api.exportUrl} download>Export all (JSONL, no audio)</a>
      </div>
      <div class="tiles tiles-5">
        <Tile label="Started" value={sum.started} />
        <Tile label="Completed" value={sum.completed} sub={`${sum.endedEarly} ended early`} />
        <Tile label="Failed" value={sum.failed} />
        <Tile label="Avg. report rating" value={sum.averageRating != null ? sum.averageRating.toFixed(2) : '—'}
          sub={sum.rated ? `out of 5 · ${sum.rated} rated` : 'out of 5 · none rated yet'} />
        <Tile label="Avg. AI cost / interview" value={usd(sum.averageCostUsd)}
          sub={sum.costed ? `over ${sum.costed} interview${sum.costed === 1 ? '' : 's'}` : undefined} />
      </div>

      <CohortChart rows={rows} />

      <div class="filters">
        <input type="search" placeholder="Search name, email, role" value={q} aria-label="Search"
          onInput={(e) => setQ((e.target as HTMLInputElement).value)} />
        <select value={filter} aria-label="Filter by status" onChange={(e) => setFilter((e.target as HTMLSelectElement).value as Filter)}>
          <option value="all">All ({rows.length})</option>
          <option value="completed">Completed</option>
          <option value="ended_early">Ended early</option>
          <option value="failed">Failed</option>
          <option value="in_progress">In progress</option>
          <option value="deleted">Removed by user</option>
        </select>
      </div>

      <div class="card table-wrap">
        <table class="table table-stack">
          <thead><tr><th>Date</th><th>User</th><th>Role</th><th>Type</th><th>Status</th><th>Rating</th><th title="Their own scores and what they answered back">Says</th><th>AI cost</th><th><span class="sr-only">Open</span></th></tr></thead>
          <tbody>
            {shown.map((r) => (
              <tr key={r.interview.id}>
                <td data-label="Date">{dateTime(r.interview.startedAt)}</td>
                <td data-label="User"><span title={r.owner.email}>{r.owner.name}</span></td>
                <td data-label="Role">{r.interview.targetRole ?? '—'}</td>
                <td data-label="Type">{interviewLabel(r.interview)}, {questionCount(r.interview.questions)}</td>
                <td data-label="Status">
                  <span class={`status status-${r.interview.status}`}>{STATUS_LABEL[r.interview.status]}</span>
                  {r.interview.deletedByUser && <span class="status status-deleted">Removed by user</span>}
                </td>
                <td data-label="Rating">{r.rating ?? '—'}</td>
                <td data-label="Says"><FeedbackCell grades={feedback.get(r.interview.id)} /></td>
                <td data-label="AI cost">{usd(r.costUsd)}</td>
                <td class="row-actions"><Link to={`/interviews/${r.interview.id}`} class="btn btn-sm">Open</Link></td>
              </tr>
            ))}
            {shown.length === 0 && <tr><td colSpan={9} class="muted">No interviews match.</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  );
}
