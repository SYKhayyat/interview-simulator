// An optional warm-up before a practice interview, turned off on the setup screen: say "I am excited" out loud, then
// start whenever you like. It is skippable and promises nothing about nerves
// (RESEARCH §5: say "practice the format", never "beat your nerves").
import { useEffect, useState } from 'preact/hooks';

/** How long the card offers, in seconds. */
const SECONDS = 30;

export function WarmUp(props: { onStart: () => void; onBack: () => void }) {
  const [left, setLeft] = useState(SECONDS);
  useEffect(() => {
    if (left === 0) return;
    const t = setTimeout(() => setLeft(left - 1), 1000);
    return () => clearTimeout(t);
  }, [left]);
  return (
    <div class="warmup">
      <div class="card">
        <h1>Before the first question</h1>
        <p class="lead">{left === 0 ? 'That is the thirty seconds. Start when you are ready.' : 'Take thirty seconds first, if you like.'}</p>
        <p class="small muted">Say it once, out loud:</p>
        <p class="warmup-say">“I am excited.”</p>
        <div class="warmup-clock">
          <span class="warmup-bar" aria-hidden="true"><span style={{ width: `${(100 * (SECONDS - left)) / SECONDS}%` }} /></span>
          <span class="warmup-left" role="timer" aria-live="off">{left} s</span>
        </div>
        <p class="small muted">
          In one study, people about to perform did better after saying they were excited than after trying to calm down
          (Brooks, 2014). That is a single study of a different situation, so this app makes no claim about your nerves.
          It is a warm-up you can skip, or turn off in the settings.
        </p>
        <div class="actions">
          <button class="btn btn-primary btn-lg" onClick={props.onStart}>Start the interview →</button>
          <button class="btn-link" onClick={props.onBack}>Back to the settings</button>
        </div>
      </div>
    </div>
  );
}
