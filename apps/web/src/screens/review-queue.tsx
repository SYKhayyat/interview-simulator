import { useEffect, useState } from 'preact/hooks';
import { api, ApiError, type ReviewQueueRow } from '../api.ts';
import { ErrorBox, Link, Loading } from '../components.tsx';
import { dateTime } from '../lib/format.ts';

/**
 * The review queue (idea 11): failed reports first, then the AI's least certain,
 * each with a "reviewed" mark the team can set and clear. Staff only.
 */
export function ReviewQueue() {
  const [rows, setRows] = useState<ReviewQueueRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = () => api.reviewQueue().then((r) => setRows(r.rows)).catch((e) => setError(e instanceof ApiError ? e.message : 'Could not load the review queue.'));
  useEffect(() => { void load(); }, []);

  const toggle = async (id: string, reviewed: boolean) => {
    setError(null);
    try {
      if (reviewed) await api.unmarkReviewed(id); else await api.markReviewed(id);
      void load();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Could not change the mark.');
    }
  };

  if (error) return <ErrorBox message={error} onRetry={() => { setError(null); void load(); }} />;
  if (!rows) return <Loading label="Loading the review queue…" />;

  return (
    <section class="card">
      <h2>Review queue</h2>
      <p class="muted small">Failed reports first, then the lowest report confidence — review where the AI is least sure.</p>
      {rows.length === 0 ? (
        <p class="muted">Nothing to review yet.</p>
      ) : (
        <div class="table-wrap">
          <table class="table table-stack">
            <thead><tr><th>Student</th><th>Date</th><th>Role</th><th>Report</th><th>Confidence</th><th>Score</th><th>Reviewed</th><th><span class="sr-only">Open</span></th></tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.interviewId}>
                  <td data-label="Student">{r.ownerName}</td>
                  <td data-label="Date">{dateTime(r.startedAt)}</td>
                  <td data-label="Role">{r.targetRole ?? '—'}</td>
                  <td data-label="Report"><span class={`status status-${r.reportStatus === 'failed' ? 'failed' : 'completed'}`}>{r.reportStatus === 'failed' ? 'Failed' : 'Ready'}</span></td>
                  <td data-label="Confidence">{r.confidence ?? '—'}</td>
                  <td data-label="Score">{r.overall ?? '—'}</td>
                  <td data-label="Reviewed">
                    <button class={`btn btn-sm ${r.reviewed ? 'btn-quiet' : ''}`} aria-pressed={r.reviewed} onClick={() => void toggle(r.interviewId, r.reviewed)}>
                      {r.reviewed ? '✓ Reviewed' : 'Mark reviewed'}
                    </button>
                  </td>
                  <td class="row-actions"><Link to={`/interviews/${r.interviewId}`} class="btn btn-sm">Open</Link></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}