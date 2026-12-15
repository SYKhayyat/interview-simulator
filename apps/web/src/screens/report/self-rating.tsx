// Before the scores are shown, ask the candidate to score themselves (§4.2).
// Kept as a wrapper around the report screen rather than inside it: while the
// card is up, none of the report is on the page, so our scores cannot colour
// theirs. A Skip is remembered per interview, so nobody is asked twice.
import { useEffect, useState } from 'preact/hooks';
import { api, ApiError } from '../../api.ts';
import { Link, Loading } from '../../components.tsx';
import { useSession } from '../../session.ts';
import { ReportScreen } from '../report.tsx';
import { selfScoreOf } from './talk-back.tsx';

const skipKey = (id: string) => `isim:self-skip:${id}`;
const skipped = (id: string): boolean => {
  try { return localStorage.getItem(skipKey(id)) === '1'; } catch { return false; }
};
const rememberSkip = (id: string) => {
  try { localStorage.setItem(skipKey(id), '1'); } catch { /* private mode: asked again next time */ }
};

type Phase = 'loading' | 'asking' | 'open';

/** The report screen, with the self-rating card in front of it when there is one to ask for. */
export function ReportWithSelfRating(props: { id: string }) {
  const { me } = useSession();
  const [phase, setPhase] = useState<Phase>('loading');
  const [turns, setTurns] = useState<{ id: string; prompt: string; label: string }[]>([]);
  const [mine, setMine] = useState<Record<string, number>>({});
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let gone = false;
    api.view(props.id).then((v) => {
      if (gone) return;
      const answers = v.turns.filter((t) => t.answer);
      // Only ask the owner, about a finished interview with a report to read, and only once.
      const worth = v.interview.ownerId === me.account.id && v.interview.status !== 'in_progress'
        && v.report?.status === 'ready' && answers.length > 0
        && answers.some((t) => selfScoreOf(v.feedback, t.id) == null) && !skipped(props.id);
      setTurns(answers.map((t, i) => ({ id: t.id, prompt: t.prompt, label: `A${i + 1}` })));
      setMine(Object.fromEntries(answers.map((t) => [t.id, selfScoreOf(v.feedback, t.id)]).filter(([, s]) => s != null)) as Record<string, number>);
      setPhase(worth ? 'asking' : 'open');
    }).catch(() => {
      // The report screen loads it again and shows the same error properly.
      if (!gone) setPhase('open');
    });
    return () => { gone = true; };
  }, [props.id]);

  const rate = async (turnId: string, score: number) => {
    setMine((m) => ({ ...m, [turnId]: score }));
    setError(null);
    try {
      await api.selfRate(props.id, turnId, score);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Your score was not saved. Please try again.');
    }
  };

  const allRated = turns.length > 0 && turns.every((t) => mine[t.id] != null);

  useEffect(() => {
    // Everyone scored: nothing left to ask, so the report opens by itself.
    if (phase === 'asking' && allRated) setPhase('open');
  }, [allRated, phase]);

  if (phase === 'loading') return <Loading />;
  if (phase === 'open') return <ReportScreen id={props.id} />;

  return (
    <div class="narrow">
      <section class="card self-rating">
        <h1>Before you read our scores</h1>
        <p class="muted">
          How do you think you did? Rate each answer out of 5, from 1 (I did not really answer it) to 5 (that was a strong answer).
          Your scores are kept beside ours, and they do not change your report.
        </p>
        <ol class="self-rating-list">
          {turns.map((t) => (
            <li key={t.id}>
              <p class="self-rating-q"><strong>{t.label}</strong> {t.prompt}</p>
              <div class="stars" role="radiogroup" aria-label={`Your score for ${t.label}`}>
                {[1, 2, 3, 4, 5].map((n) => (
                  <button key={n} role="radio" aria-checked={mine[t.id] === n} class={`star ${mine[t.id] === n ? 'star-on' : ''}`}
                    onClick={() => void rate(t.id, n)}>{n}</button>
                ))}
                {mine[t.id] == null && <span class="small muted">Not rated yet</span>}
              </div>
            </li>
          ))}
        </ol>
        {error && <p class="error-text" role="alert">{error}</p>}
        <div class="actions">
          <button class="btn btn-primary btn-lg" disabled={!allRated} onClick={() => setPhase('open')}>
            {allRated ? 'See my report' : 'See my report (rate each answer first)'}
          </button>
          <button class="btn btn-lg" onClick={() => { rememberSkip(props.id); setPhase('open'); }}>Skip</button>
          <Link to="/history" class="btn btn-quiet btn-lg">Back to History</Link>
        </div>
        <p class="small muted">Skip means it is not asked again for this interview.</p>
      </section>
    </div>
  );
}
