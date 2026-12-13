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
      <h1>Before you start</h1>
      <p>Please read this once:</p>
      <ul class="notice-list">
        <li><strong>Your voice and transcript are recorded and saved.</strong></li>
        <li>The product team and the instructor can read and hear them, to improve the product.</li>
        <li><strong>Hide from my history</strong> takes an interview off your list, but the team keeps its copy. <strong>Delete permanently</strong> erases it for you and the team.</li>
        <li>Recordings go only to the AI services that transcribe and review them, and are not used for anything else.</li>
      </ul>
      <p class="small muted">Read the full <a href="/privacy.html" target="_blank" rel="noopener">privacy notice</a>.</p>
      {error && <ErrorBox message={error} />}
      <div class="actions">
        <button class="btn btn-primary" disabled={busy} onClick={accept}>I accept</button>
        <button class="btn" onClick={() => void signOut()}>Sign out</button>
      </div>
    </div>
  );
}
