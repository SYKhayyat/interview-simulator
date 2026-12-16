// An optional warm-up before a practice interview, turned off on the setup screen: say "I am excited" out loud,
// and the interview starts by itself when the bar is full, or sooner with the button.
import { useEffect, useState } from 'preact/hooks';
import { Spinner } from '../components.tsx';

/** How long the card waits before the interview starts, in seconds. */
const SECONDS = 30;

/** `busy`: the interview is being started. The card stays up until it opens. */
export function WarmUp(props: { busy: boolean; onStart: () => void; onBack: () => void }) {
  const { busy, onStart } = props;
  const [left, setLeft] = useState(SECONDS);
  useEffect(() => {
    if (busy) return; // started with the button: the clock must not start it a second time
    if (left === 0) { onStart(); return; }
    const t = setTimeout(() => setLeft(left - 1), 1000);
    return () => clearTimeout(t);
  }, [left, busy]);
  return (
    <div class="warmup">
      <div class="card">
        <h1>Before the first question</h1>
        <p class="lead">Say it once, out loud:</p>
        <p class="warmup-say">“I am excited.”</p>
        <div class="warmup-clock">
          <span class="warmup-bar" aria-hidden="true"><span style={{ width: `${(100 * (SECONDS - left)) / SECONDS}%` }} /></span>
          <span class="warmup-left" role="timer" aria-live="off">{left} s</span>
        </div>
        <p class="small muted">The interview starts by itself when the bar is full.</p>
        <div class="actions">
          <button class="btn btn-primary btn-lg" disabled={busy} onClick={onStart}>{busy ? <><Spinner /> Starting…</> : 'Start now →'}</button>
          <button class="btn-link" disabled={busy} onClick={props.onBack}>Back to the settings</button>
        </div>
      </div>
    </div>
  );
}
