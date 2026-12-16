import { useEffect, useRef, useState } from 'preact/hooks';
import { api, ApiError, type Interview, type Turn } from '../api.ts';
import { ErrorBox, Link, Loading, Spinner, Steps, Wave } from '../components.tsx';
import { CheckpointPanel } from '../interview/checkpoint.tsx';
import { InterviewController, type InterviewState } from '../interview/controller.ts';
import { OneWayPanel } from '../interview/one-way.tsx';
import { formatLabel } from '@isim/core/formats';
import { duration } from '../lib/format.ts';
import { cueText } from '../lib/cues.ts';
import { aidOn, mobile, setAid, type PracticeAid } from '../lib/practice-aids.ts';
import { navigate } from '../router.ts';
import { useSession } from '../session.ts';

/** Past this many words the live cue adds a count, so a long answer is visible while it happens. */
const CUE_WORDS = 250;

// Browsers only allow speech after a click on the page. An interview started
// by the Start button has that; one reopened by address shows a Resume button.
// The Start button also already holds the first question, so the live screen
// takes it from there instead of asking the server for the interview again.
interface Started { interview: Interview; turn: Turn }
let startedHere: Started | null = null;
export const markStartedHere = (r: Started) => { startedHere = r; };

/** A practice aid that can also be switched during the interview. */
function useAid(aid: PracticeAid): [boolean, (on: boolean) => void] {
  const [on, setOn] = useState(() => aidOn(aid));
  return [on, (v) => { setOn(v); setAid(aid, v); }];
}

export function Live(props: { id: string }) {
  const { me } = useSession();
  const [ctl, setCtl] = useState<InterviewController | null>(null);
  const [state, setState] = useState<InterviewState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [needsResume, setNeedsResume] = useState(false);
  const [showLive, setShowLive] = useAid('transcript');
  const [showTimer, setShowTimer] = useAid('timer');
  const [showCues, setShowCues] = useAid('cues');
  // Asked for at the setup: the button to bring the count back must outlive hiding it.
  const [cuesOffered] = useState(showCues);
  const [hintsOn] = useAid('hints');
  // Chosen on the setup screen, and kept for the whole interview.
  const [canSkip] = useAid('skip');
  const [canPause] = useAid('pause');
  const ctlRef = useRef<InterviewController | null>(null);

  useEffect(() => {
    let cancelled = false;
    const open = (interview: Interview, turn: Turn, answered: number, resume: boolean) => {
      if (cancelled) return;
      const oneWay = interview.format === 'one_way';
      const c = new InterviewController(interview, turn, answered, {
        config: me.config, liveTranscript: !mobile() && !oneWay, questionText: aidOn('question'), resumed: resume,
        cues: aidOn('cues'), hints: aidOn('hints'),
      });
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
  const timerOn = practice && showTimer;
  const remainingMs = me.config.maxAnswerMs - s.elapsedMs;
  // The real gap between the warning and the limit, which dev mode can shorten (AUDIT-REFRESH U6).
  const warnGapSec = Math.max(1, Math.round((me.config.maxAnswerMs - me.config.warnAtMs) / 1000));
  const closing = s.turn.kind === 'closing';
  // A check-in is a practice aid, and only worth opening once an answer is in and
  // the interview is in a moment that can be held still.
  const canCheckIn = practice && !oneWay && s.answered > 0 && !s.reply && (s.phase === 'listening' || s.phase === 'speaking');
  const cue = cueText(s.cues, CUE_WORDS);
  const speaker = s.phase === 'speaking' || s.repeating ? 'Interviewer is speaking'
    : s.phase === 'thinking' ? 'Your thinking time'
      : s.paused ? 'Paused' : s.phase === 'listening' ? (closing ? 'Your turn — ask your questions out loud' : 'Your turn — answer out loud') : s.phase === 'uploading' ? 'Interviewer is thinking' : '';

  if (needsResume) {
    return (
      <div class="card narrow">
        <h1>Resume your interview</h1>
        <p>Your earlier answers are saved. The interviewer will ask the current question again.</p>
        <p class="muted">{oneWay
          ? 'One-way format: each question is shown, then a moment to think, then one take.'
          : practice
            ? 'Practice mode, with the help you chose when you set it up.'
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
          {practice && (closing ? ' · Your turn to ask' : ` · Question ${Math.min(s.turn.mainIndex + 1, total)} of ${total}`)}
          {practice && total > 1 && total <= 12 && (
            <span class="progress-dots" aria-hidden="true">
              {Array.from({ length: total }, (_, k) => (
                <i key={k} class={closing || k < s.turn.mainIndex ? 'pd-done' : k === s.turn.mainIndex ? 'pd-now' : ''} />
              ))}
            </span>
          )}
          {practice && s.turn.kind === 'follow_up' && ' · follow-up'}
          {s.interview.targetRole && ` · ${s.interview.targetRole}`}
        </span>
        {practice && !oneWay && (
          <span class="timer-row">
            {timerOn && s.phase === 'listening' && (
              <span class={`timer ${s.warned ? 'timer-warn' : ''}`} aria-live="off">{duration(s.elapsedMs)} / {duration(me.config.maxAnswerMs)}</span>
            )}
            <button class="btn-link small" onClick={() => {
              setShowTimer(!showTimer);
              api.event(s.interview.id, showTimer ? 'timer_hidden' : 'timer_shown', s.turn.id);
            }}>{showTimer ? 'Hide timer' : 'Show timer'}</button>
          </span>
        )}
      </div>

      <div class="card live-card">
        <div class={`speaker speaker-${s.repeating ? 'speaking' : s.paused ? 'paused' : s.phase}`} aria-live="polite">
          <span class="dot" aria-hidden="true" />
          {speaker}
        </div>
        {s.showQuestion && <p class="question">{s.reply ?? s.turn.prompt}</p>}
        {oneWay && <OneWayPanel clock={s.oneWay} />}
        {practice && !s.showQuestion && !s.reply && (
          <button class="btn-link small" onClick={() => ctl.revealQuestion()}>Show the question</button>
        )}
        {/* The wave follows the interviewer's voice only. While the mic is listening there
            is nothing to draw: the wait for the candidate is not a sound, and a wave
            dancing through it says the opposite of the "silences are fine" line below. */}
        {s.voicePlaying && <Wave active bars={32} />}

        {practice && (canSkip || oneWay) && s.phase === 'speaking' && !s.reply && (
          <button class="btn-link small" onClick={() => ctl.skipSpeaking()}>{s.showQuestion ? "Skip reading — I've read the question" : 'Skip reading'}</button>
        )}

        {s.warned && s.phase === 'listening' && (
          <div class="alert alert-warn" role="alert">
            {warnGapSec} seconds left for this answer. It will be sent automatically at {duration(me.config.maxAnswerMs)}
            {timerOn && remainingMs > 0 && ` (${Math.ceil(remainingMs / 1000)} s)`}.
          </div>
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

        {s.phase === 'listening' && (!practice || oneWay) && (
          <p class="muted small center-text">Recording. Short silences are fine. Press {closing ? 'Done asking' : 'Done answering'} when you finish.{closing && ' No questions? Just say so.'}</p>
        )}
        {s.phase === 'listening' && practice && !oneWay && (
          <div class="transcript-box">
            <div class="transcript-head">
              <span class="small muted">Live transcript {s.liveAvailable ? '(preview)' : ''}</span>
              {s.liveAvailable && cuesOffered && (
                <button class="btn-link small" onClick={() => {
                  setShowCues(!showCues);
                  api.event(s.interview.id, showCues ? 'cues_hidden' : 'cues_shown', s.turn.id);
                }}>{showCues ? 'Hide cues' : 'Show cues'}</button>
              )}
              {s.liveAvailable && (
                <button class="btn-link small" onClick={() => {
                  setShowLive(!showLive);
                  api.event(s.interview.id, showLive ? 'transcript_hidden' : 'transcript_shown', s.turn.id);
                }}>{showLive ? 'Hide' : 'Show'}</button>
              )}
            </div>
            {s.liveAvailable
              ? showLive && <p class="transcript">{s.live || <span class="muted">{s.paused ? 'Paused.' : 'Listening… take your time. Silences are fine.'}</span>}</p>
              : <p class="muted small">{s.liveFailed ? "This browser can't show a live transcript (Chrome or Edge can). " : ''}Recording. Your answer is transcribed when you press {closing ? 'Done asking' : 'Done answering'}. Pauses are fine.</p>}
          </div>
        )}

        {/* The line about the last answer. It is about the answer that just ended, so
            it sits under the question rather than where the next answer is given. */}
        {practice && hintsOn && s.hint && (
          <div class="hint-line" role="status">
            <span class="hint-label">{s.reply ? 'On that one' : 'Last answer'}</span>
            <span class="hint-text">{s.hint.text}</span>
            <button class="btn-link small" onClick={() => ctl.dismissHint()}>Dismiss</button>
          </div>
        )}

        {/* A count of what the words already say. Off unless it was asked for, and never a score. */}
        {cue && showCues && s.phase === 'listening' && !s.paused && (
          <p class="cue-line small" role="status" aria-live="off">{cue}</p>
        )}

        {s.paused && <div class="alert" role="status">Paused. Nothing is being recorded and the clock has stopped. Press Resume answer when you're ready.</div>}

        <div class="live-actions">
          {s.phase === 'listening' && practice && canPause && !oneWay && (
            <button class="btn btn-lg" onClick={() => (s.paused ? ctl.resume() : ctl.pause())}>{s.paused ? 'Resume answer' : 'Pause'}</button>
          )}
          {s.phase === 'listening' && !practice && (
            <button class="btn btn-lg" disabled={s.repeatUsed} onClick={() => void ctl.repeat()}>
              {s.repeating ? 'Repeating…' : s.repeatUsed ? 'Already repeated' : 'Could you repeat that?'}
            </button>
          )}
          {s.phase === 'listening' && <button class="btn btn-primary btn-lg" disabled={s.repeating} onClick={() => void ctl.done()}>{closing ? 'Done asking' : 'Done answering'}</button>}
          {s.phase === 'uploading' && <button class="btn btn-primary btn-lg" disabled><Spinner /> Saving your answer…</button>}
          {s.phase === 'thinking' && <button class="btn btn-primary btn-lg" onClick={() => ctl.startTake()}>I'm ready, start recording</button>}
          {s.phase === 'speaking' && (s.reply
            ? <button class="btn btn-primary btn-lg" onClick={() => ctl.skipSpeaking()}>Go to my report →</button>
            : <button class="btn btn-primary btn-lg" disabled>{closing ? 'Done asking' : 'Done answering'}</button>)}
        </div>
      </div>

      {s.phase !== 'failed' && s.phase !== 'finished' && !s.reply && (
        <div class="end-row">
          {canCheckIn && (
            <button class="btn-link" onClick={() => ctl.checkIn()}>How am I doing so far?</button>
          )}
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

      {s.checkingIn && <CheckpointPanel interview={s.interview} onClose={() => ctl.backToInterview()} />}
    </div>
  );
}
