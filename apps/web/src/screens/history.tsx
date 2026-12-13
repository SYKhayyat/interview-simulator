import { useEffect, useState } from 'preact/hooks';
import { modeLabel, questionCount } from '@isim/core/labels';
import { api, ApiError, type Interview } from '../api.ts';
import { ErrorBox, Link, Loading } from '../components.tsx';
import { dateTime, STATUS_LABEL } from '../lib/format.ts';

export function History() {
  const [list, setList] = useState<Interview[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState<string | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);
  /** The interview just removed, offered back with Undo (AUDIT-REFRESH U8). */
  const [undo, setUndo] = useState<{ id: string } | null>(null);

  const load = () => api.history().then((r) => setList(r.interviews)).catch((e) => setError(e instanceof ApiError ? e.message : 'Could not load History.'));
  useEffect(() => { void load(); }, []);

  const remove = async (id: string) => {
    setRemoving(id);
    try {
      await api.remove(id);
      setList((l) => l?.filter((i) => i.id !== id) ?? null);
      setConfirming(null);
      setUndo({ id });
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Could not remove it.');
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
        <h1>History</h1>
        <Link to="/" class="btn btn-primary">New interview</Link>
      </div>
      {undo && (
        <div class="alert" role="status">
          Removed from your History.{' '}
          <button class="btn-link" onClick={() => void undoRemove()}>Undo</button>{' '}
          <button class="btn-link" onClick={() => setUndo(null)}>Dismiss</button>
        </div>
      )}
      {list.length === 0 ? (
        <div class="card center-block"><p>No interviews yet.</p><Link to="/" class="btn btn-primary">Start your first one</Link></div>
      ) : (
        <div class="card table-wrap">
          <table class="table table-stack">
            <thead><tr><th>Date</th><th>Target role</th><th>Type</th><th>Status</th><th><span class="sr-only">Actions</span></th></tr></thead>
            <tbody>
              {list.map((i) => (
                <tr key={i.id}>
                  <td data-label="Date">{dateTime(i.startedAt)}</td>
                  <td data-label="Role">{i.targetRole ?? <span class="muted">—</span>}</td>
                  <td data-label="Type">{modeLabel(i.mode)}, {questionCount(i.questions)}</td>
                  <td data-label="Status"><span class={`status status-${i.status}`}>{STATUS_LABEL[i.status]}</span></td>
                  <td class="row-actions">
                    {confirming === i.id ? (
                      <span class="confirm">
                        <span class="small">Remove from your History? The team keeps its copy.</span>
                        <button class="btn btn-danger btn-sm" disabled={removing === i.id} onClick={() => void remove(i.id)}>Remove</button>
                        <button class="btn btn-sm" onClick={() => setConfirming(null)}>Cancel</button>
                      </span>
                    ) : (
                      <>
                        <Link to={i.status === 'in_progress' ? `/interviews/${i.id}/live` : `/interviews/${i.id}`} class="btn btn-sm">
                          {i.status === 'in_progress' ? 'Continue' : 'Open'}
                        </Link>
                        <button class="btn btn-sm btn-quiet" onClick={() => setConfirming(i.id)}>Remove from history</button>
                      </>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
