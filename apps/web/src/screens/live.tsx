import { useEffect, useRef, useState } from 'preact/hooks';
import { api, ApiError, type Interview, type Turn } from '../api.ts';
import { ErrorBox, Link, Loading, Spinner, Steps, Wave } from '../components.tsx';
import { InterviewController, type InterviewState } from '../interview/controller.ts';
import { OneWayPanel } from '../interview/one-way.tsx';
import { formatLabel } from '@isim/core/formats';
import { duration } from '../lib/format.ts';
import { navigate } from '../router.ts';
import { useSession } from '../session.ts';

// Browsers only allow speech after a click on the page. An interview started
// by the Start button has that; one reopened by address shows a Resume button.
// The Start button also already holds the first question, so the live screen
// takes it from there instead of asking the server for the interview again.
interface Started { interview: Interview; turn: Turn }
let startedHere: Started | null = null;
export const markStartedHere = (r: Started) => { startedHere = r; };

/** An on/off choice remembered in this browser. */
function useRemembered(key: string): [boolean, (on: boolean) => void] {
  const [on, setOn] = useState(() => { try { return localStorage.getItem(key) !== 'off'; } catch { return true; } });
  return [on, (v) => { setOn(v); try { localStorage.setItem(key, v ? 'on' : 'off'); } catch { /* private window: this visit only */ } }];
}

const mobile = () => /Android|iPhone|iPad|iPod/i.test(navigator.userAgent) || (navigator.maxTouchPoints > 1 && /Mac/.test(navigator.userAgent));

export function Live(props: { id: string }) {
  const { me } = useSession();
  const [ctl, setCtl] = useState<InterviewController | null>(null);
  const [state, setState] = useState<InterviewState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [needsResume, setNeedsResume] = useState(false);
  const [showLive, setShowLive] = useRemembered('isim.transcript');
  const [showTimer, setShowTimer] = useRemembered('isim.timer');
  const [showNudge, setShowNudge] = useRemembered('isim.nudge');
  const ctlRef = useRef<InterviewController | null>(null);

  useEffect(() => {
    let cancelled = false;
    const open = (interview: Interview, turn: Turn, answered: number, resume: boolean) => {
      if (cancelled) return;
      const c = new InterviewController(interview, turn, answered, { config: me.config, liveTranscript: !mobile(), resumed: resume, nudge: showNudge });
      ctlRef.current = c;
      c.subscribe(setState);
      setState(c.state);
      setCtl(c);
      // Resuming is a click too, but the browser's speech permission was given on
      // an earlier page load: the Resume button is what it needs now.
      if (resume) setNeedsResume(true); else void c.ask();
    };
    // The started interview's first question came with the Start reply: asking
    // for it again was one round trip of silence before the interviewer spoke.
    const fresh = startedHere?.interview.id === props.id ? startedHere : null;
    startedHere = null;
    if (fresh) open(fresh.interview, fresh.turn, 0, false);
    else {
      api.view(props.id).then((v) => {
        if (cancelled) return;
        if (v.interview.status !== 'in_progress') { navigate(`/interviews/${props.id}`, { replace: true }); return; }
        const turn = v.turns[v.turns.length - 1];
        if (!turn || turn.answer) { setError('This interview has no open question.'); return; }
        open(v.interview, turn, v.turns.filter((t) => t.answer).length, true);
      }).catch((e) => setError(e instanceof ApiError ? e.message : 'Could not load the interview.'));
    }
    return () => { cancelled = true; ctlRef.current?.dispose(); };
  }, [props.id]);

  // The nudge switch applies to the answer in progress, not only the next one.
  useEffect(() => { ctlRef.current?.setNudge(showNudge); }, [showNudge]);

  useEffect(() => {
    const vis = () => api.event(props.id, document.hidden ? 'page_hidden' : 'page_visible');
    document.addEventListener('visibilitychange', vis);
    return () => document.removeEventListener('visibilitychange', vis);
  }, [props.id]);

  useEffect(() => {
    if (state?.phase === 'finished') navigate(`/interviews/${props.id}`, { replace: true });
  }, [state?.phase]);

  // Leaving mid-answer loses that answer: ask the browser to confirm.
  useEffect(() => {
    if (state?.phase !== 'listening' && state?.phase !== 'uploading') return;
    const h = (e: BeforeUnloadEvent) => { e.preventDefault(); };
    window.addEventListener('beforeunload', h);
    return () => window.removeEventListener('beforeunload', h);
  }, [state?.phase]);

  if (error) return <div class="narrow"><ErrorBox message={error} /><p><Link to="/history">Go to History</Link></p></div>;
  if (!ctl || !state) return <Loading label="Loading the interview…" />;

  const s = state;
  const total = s.interview.questions;
  const practice = s.interview.mode === 'practice';
  const oneWay = s.interview.format === 'one_way';
  const timerOn = practice && showTimer && !oneWay;
  const remainingMs = me.config.maxAnswerMs - s.elapsedMs;
  // The real gap between the warning and the limit, which dev mode can shorten (AUDIT-REFRESH U6).
  const warnGapSec = Math.max(1, Math.round((me.config.maxAnswerMs - me.config.warnAtMs) / 1000));
  const speaker = s.phase === 'speaking' || s.repeating ? 'Interviewer is speaking'
    : s.phase === 'thinking' ? 'Your thinking time'
      : s.paused ? 'Paused' : s.phase === 'listening' ? 'Your turn — answer out loud' : s.phase === 'uploading' ? 'Interviewer is thinking' : '';

  if (needsResume) {
    return (
      <div class="card narrow">
        <h1>Resume your interview</h1>
        <p>Your earlier answers are saved. The interviewer will ask the current question again.</p>
        <p class="muted">{oneWay
          ? 'One-way format: each question is shown, then a moment to think, then one take.'
          : practice
            ? 'Practice mode: you see each question and can pause your answer.'
            : 'Interview mode: you only hear each question, and you cannot pause.'}</p>
        <button class="btn btn-primary btn-lg" onClick={() => { setNeedsResume(false); void ctl.ask(); }}>Resume</button>
      </div>
    );
  }

  return (
    <div class="live">
      <Steps at={2} />
      <div class="live-head">
        <span class="muted">
          <strong>{oneWay ? formatLabel('one_way') : practice ? 'Practice' : 'Interview'}</strong>
          {practice && ` · Question ${Math.min(s.turn.mainIndex + 1, total)} of ${total}`}
          {practice && total > 1 && total <= 12 && (
            <span class="progress-dots" aria-hidden="true">
              {Array.from({ length: total }, (_, k) => (
                <i key={k} class={k < s.turn.mainIndex ? 'pd-done' : k === s.turn.mainIndex ? 'pd-now' : ''} />
              ))}
            </span>
          )}
          {practice && s.turn.kind === 'follow_up' && ' · follow-up'}
          {s.interview.targetRole && ` · ${s.interview.targetRole}`}
        </span>
        {practice && (
          <span class="timer-row">
            {timerOn && s.phase === 'listening' && (
              <span class={`timer ${s.warned ? 'timer-warn' : ''}`} aria-live="off">{duration(s.elapsedMs)} / {duration(me.config.maxAnswerMs)}</span>
            )}
            <button class="btn-link small" onClick={() => {
              setShowTimer(!showTimer);
              api.event(s.interview.id, showTimer ? 'timer_hidden' : 'timer_shown', s.turn.id);
            }}>{showTimer ? 'Hide timer' : 'Show timer'}</button>
            {!oneWay && (
              <button class="btn-link small" title="The interviewer cuts in once if an answer runs well past its length, to ask for the result."
                onClick={() => setShowNudge(!showNudge)}>{showNudge ? 'Turn off nudge' : 'Turn on nudge'}</button>
            )}
          </span>
        )}
      </div>

      <div class="card live-card">
        <div class={`speaker speaker-${s.repeating ? 'speaking' : s.paused ? 'paused' : s.phase}`} aria-live="polite">
          <span class="dot" aria-hidden="true" />
          {speaker}
        </div>
        {s.showQuestion && <p class="question">{s.turn.prompt}</p>}
        {oneWay && <OneWayPanel clock={s.oneWay} phase={s.phase} />}
        <Wave active={s.phase === 'speaking' || (s.phase === 'listening' && !s.paused)} bars={32} />

        {practice && s.phase === 'speaking' && (
          <button class="btn-link small" onClick={() => ctl.skipSpeaking()}>Skip reading — I've read the question</button>
        )}

        {s.warned && s.phase === 'listening' && (
          <div class="alert alert-warn" role="alert">
            {warnGapSec} seconds left for this answer. It will be sent automatically at {duration(me.config.maxAnswerMs)}
            {timerOn && remainingMs > 0 && ` (${Math.ceil(remainingMs / 1000)} s)`}.
          </div>
        )}
        {s.nudgeAtMs !== null && s.phase === 'listening' && (
          <p class="muted small center-text">The interviewer cut in once, to ask for the result. Your answer is not being recorded while they speak.</p>
        )}
        {s.notice && <div class="alert" role="status">{s.notice}</div>}
        {s.error && (
          <ErrorBox message={s.error}>
            <div class="actions">
              <Link to={`/interviews/${s.interview.id}`} class="btn">See what was saved</Link>
              <Link to="/" class="btn">New interview</Link>
            </div>
          </ErrorBox>
        )}

        {s.phase === 'listening' && !practice && (
          <p class="muted small center-text">Recording. Short silences are fine. Press Done answering when you finish.</p>
        )}
        {s.phase === 'listening' && practice && (
          <div class="transcript-box">
            <div class="transcript-head">
              <span class="small muted">Live transcript {s.liveAvailable ? '(preview)' : ''}</span>
              {s.liveAvailable && (
                <button class="btn-link small" onClick={() => {
                  setShowLive(!showLive);
                  api.event(s.interview.id, showLive ? 'transcript_hidden' : 'transcript_shown', s.turn.id);
                }}>{showLive ? 'Hide' : 'Show'}</button>
              )}
            </div>
            {s.liveAvailable
              ? showLive && <p class="transcript">{s.live || <span class="muted">{s.paused ? 'Paused.' : 'Listening… take your time. Silences are fine.'}</span>}</p>
              : <p class="muted small">{s.liveFailed ? "This browser can't show a live transcript (Chrome or Edge can). " : ''}Recording. Your answer is transcribed when you press Done answering. Pauses are fine.</p>}
          </div>
        )}

        {s.paused && <div class="alert" role="status">Paused. Nothing is being recorded and the clock has stopped. Press Resume answer when you're ready.</div>}

        <div class="live-actions">
          {s.phase === 'listening' && practice && !oneWay && (
            <button class="btn btn-lg" onClick={() => (s.paused ? ctl.resume() : ctl.pause())}>{s.paused ? 'Resume answer' : 'Pause'}</button>
          )}
          {s.phase === 'listening' && !practice && (
            <button class="btn btn-lg" disabled={s.repeatUsed} onClick={() => void ctl.repeat()}>
              {s.repeating ? 'Repeating…' : s.repeatUsed ? 'Already repeated' : 'Could you repeat that?'}
            </button>
          )}
          {s.phase === 'listening' && <button class="btn btn-primary btn-lg" disabled={s.repeating} onClick={() => void ctl.done()}>Done answering</button>}
          {s.phase === 'uploading' && <button class="btn btn-primary btn-lg" disabled><Spinner /> Saving your answer…</button>}
          {(s.phase === 'speaking' || s.phase === 'thinking') && <button class="btn btn-primary btn-lg" disabled>Done answering</button>}
        </div>
      </div>

      {s.phase !== 'failed' && s.phase !== 'finished' && (
        <div class="end-row">
          {s.confirmingEnd ? (
            <div class="confirm" role="alertdialog" aria-label="End interview?">
              <span>End the interview now? {s.phase === 'listening' ? 'The answer in progress is not saved. ' : ''}
                {s.answered > 0 ? `You'll get a report on your ${s.answered} answer${s.answered > 1 ? 's' : ''}.` : 'No answers yet, so there will be no report.'}</span>
              <button class="btn btn-danger" onClick={() => void ctl.end()}>End interview</button>
              <button class="btn" onClick={() => ctl.cancelEnd()}>Keep going</button>
            </div>
          ) : (
            <button class="btn-link" onClick={() => ctl.askEnd()} disabled={s.phase === 'uploading'}>End interview</button>
          )}
        </div>
      )}
    </div>
  );
}
