import { useState } from 'preact/hooks';
import { api, ApiError } from '../api.ts';
import { ErrorBox } from '../components.tsx';
import { useSession } from '../session.ts';

/** The recording notice (spec A4), shown once before Setup. */
export function Notice() {
  const { refresh, signOut } = useSession();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const accept = async () => {
    setBusy(true);
    try {
      await api.acceptNotice();
      await refresh();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Could not save. Please try again.');
      setBusy(false);
    }
  };

  return (
    <div class="card narrow">
      <div class="notice-head">
        <div>
          <h1>One thing before you start</h1>
          <p class="muted" style={{ margin: 0 }}>A quick read about your recordings. You'll only see this once.</p>
        </div>
      </div>
      <ul class="notice-list">
        <li><strong>Your voice and transcript are recorded and saved</strong>, so you can replay them in your report.</li>
        <li>The product team and the instructor can read and hear them, to improve the product.</li>
        <li><strong>Hide from my history</strong> takes an interview off your list, but the team keeps its copy. <strong>Delete permanently</strong> erases it for you and the team.</li>
        <li>Recordings and transcripts go to the AI services that transcribe and review them. Those services may use them to improve their own models.</li>
      </ul>
      <p class="small muted">Read the full <a href="/privacy.html" target="_blank" rel="noopener">privacy notice</a>.</p>
      {error && <ErrorBox message={error} />}
      <div class="actions">
        <button class="btn btn-primary btn-lg" disabled={busy} onClick={accept}>{busy ? 'Saving…' : 'I accept, let’s start'}</button>
        <button class="btn btn-quiet" onClick={() => void signOut()}>Sign out</button>
      </div>
    </div>
  );
}
