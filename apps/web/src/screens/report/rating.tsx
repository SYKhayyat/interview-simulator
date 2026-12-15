// "How useful was this report?" — the rating the owner leaves on their own report.
import { useState } from 'preact/hooks';
import { api, ApiError, type Report } from '../../api.ts';

export function Rating(props: { id: string; report: Report; initial: number | null; initialComment: string }) {
  const [score, setScore] = useState<number | null>(props.initial);
  const [comment, setComment] = useState(props.initialComment ?? '');
  const [state, setState] = useState<'idle' | 'saving' | 'saved' | 'error'>(props.initial ? 'saved' : 'idle');
  const [error, setError] = useState('');
  const save = async (s: number | null) => {
    if (!s) return;
    setState('saving');
    try {
      await api.rate(props.id, s, comment.trim());
      setState('saved');
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Could not save the rating.');
      setState('error');
    }
  };
  return (
    <section class="card rating">
      <h2>How useful was this report?</h2>
      <div class="stars" role="radiogroup" aria-label="Rating from 1 to 5"
        onKeyDown={(e) => {
          if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) return;
          e.preventDefault();
          const step = e.key === 'ArrowLeft' || e.key === 'ArrowDown' ? -1 : 1;
          const next = Math.min(5, Math.max(1, (score ?? 0) + step));
          setScore(next);
        }}>
        {[1, 2, 3, 4, 5].map((n) => (
          // A star click saves straight away; the button below is for changing the comment (AUDIT-REFRESH U4).
          <button key={n} role="radio" aria-checked={score === n} class={`star ${score === n ? 'star-on' : ''}`}
            onClick={() => { setScore(n); void save(n); }}>{n}</button>
        ))}
        <span class="small muted">1 = not useful · 5 = very useful</span>
      </div>
      <textarea rows={2} maxLength={2000} placeholder="Comment (optional)" value={comment}
        onInput={(e) => { setComment((e.target as HTMLTextAreaElement).value); setState('idle'); }} />
      <div class="actions">
        <button class="btn btn-primary" disabled={!score || state === 'saving'} onClick={() => void save(score)}>
          {state === 'saving' ? 'Saving…' : state === 'saved' ? 'Save comment' : 'Save rating'}
        </button>
        {state === 'saved' && <span class="ok" role="status">✓ Saved. Thank you!</span>}
        {state === 'error' && <span class="error-text" role="alert">{error}</span>}
      </div>
    </section>
  );
}
