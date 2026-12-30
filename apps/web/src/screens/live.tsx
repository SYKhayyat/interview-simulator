import { useEffect, useRef, useState } from 'preact/hooks';
import { api, ApiError, type Interview, type Turn } from '../api.ts';
import { ErrorBox, Link, Loading, Spinner, Steps, Wave } from '../components.tsx';
import { CheckpointPanel } from '../interview/checkpoint.tsx';
import { InterviewController, type InterviewState } from '../interview/controller.ts';
import { OneWayPanel } from '../interview/one-way.tsx';
import { LastAnswerTip } from '../interview/tip.tsx';
import { formatLabel } from '@isim/core/formats';
import { ROLE_LEVEL_LABELS } from '@isim/core';
import { duration } from '../lib/format.ts';
import { keepScreenOn } from '../lib/wake-lock.ts';
import { aidOn, mobile, setAid, type PracticeAid } from '../lib/practice-aids.ts';
import { navigate } from '../router.ts';
import { useSession } from '../session.ts';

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
  const [hintsOn] = useAid('hints');
  // Chosen on the setup screen, and kept for the whole interview.
  const [canSkip] = useAid('skip');
  const [canPause] = useAid('pause');
  const ctlRef = useRef<InterviewController | null>(null);
  /** What the AI Grader account has typed for the current answer. */
  const [typed, setTyped] = useState('');
  const grader = !!me.account.grader;

  useEffect(() => { setTyped(''); }, [state?.turn.id]);

  useEffect(() => {
    let cancelled = false;
    const open = (interview: Interview, turn: Turn, answered: number, resume: boolean) => {
      if (cancelled) return;
      const oneWay = interview.format === 'one_way';
      const c = new InterviewController(interview, turn, answered, {
        config: me.config, liveTranscript: !grader && !mobile() && !oneWay, questionText: aidOn('question'), resumed: resume,
        hints: aidOn('hints'), pauseWhenAway: !grader && mobile(), typedAnswers: grader, doneTailMs: 600,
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
    const vis = () => {
      api.event(props.id, document.hidden ? 'page_hidden' : 'page_visible');
      ctlRef.current?.setAway(document.hidden);
    };
    document.addEventListener('visibilitychange', vis);
    return () => document.removeEventListener('visibilitychange', vis);
  }, [props.id]);

  // Nobody touches the screen during an answer, so a phone would lock itself.
  const running = !!state && !needsResume && state.phase !== 'finished' && state.phase !== 'failed';
  useEffect(() => (running ? keepScreenOn() : undefined), [running]);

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

  // Space finishes the answer, so nobody hunts for the mouse mid-answer. It waits
  // a second, so a stray press cannot send an empty one, and steps aside for
  // everything that already uses Space: typing, a focused button or link, the
  // check-in, the end confirmation, a paused answer.
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if (e.code !== 'Space' || e.repeat) return;
      const c = ctlRef.current;
      if (!c) return;
      const s = c.state;
      if (s.phase !== 'listening' || s.repeating || s.confirmingEnd || s.checkingIn || s.error) return;
      // Same guards as the Done button: a paused answer with almost nothing on
      // it continues on its own, and Space does not finish it.
      if (s.paused && s.elapsedMs < 2000) return;
      if (s.elapsedMs < 1000) return;
      const t = e.target as HTMLElement | null;
      const tag = t?.tagName;
      if (t && (t.isContentEditable || tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT')) return;
      // A focused button or link gets the keypress itself; Space on a closed
      // <details> opens it. Only a bare page-wide press finishes the answer.
      if (t && (tag === 'BUTTON' || tag === 'A' || tag === 'SUMMARY')) return;
      e.preventDefault();
      api.event(s.interview.id, 'answer_done_space', s.turn.id);
      void c.done();
    };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, []);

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
  // Until the voice can be heard, nobody is speaking yet.
  const asking = s.phase === 'speaking' || s.repeating;
  const recording = s.phase === 'listening' && !s.typed && !s.paused && !s.repeating && !s.micLost;
  // Sending a paused answer with next to nothing in it only comes back as "nothing heard".
  const nothingYet = s.paused && s.elapsedMs < 2000;
  // Whether ending now would keep the answer in progress (idea 5): the same test end() applies.
  const keptOnEnd = s.phase === 'uploading' || (s.phase === 'listening' && (s.typed ? !!typed.trim() : s.elapsedMs >= 1000));
  // Questions asked on the closing turn are not one of "your answers".
  const totalOnEnd = s.answered + (keptOnEnd && !closing ? 1 : 0);
  // Phones are never asked for a live transcript, so there is no box to explain there.
  const hasLiveBox = s.liveAvailable || s.liveFailed;
  const speaker = asking ? (s.voicePlaying ? 'Interviewer is speaking' : 'One moment…')
    : s.phase === 'thinking' ? 'Your thinking time'
      : s.typed && s.phase === 'listening' ? (closing ? 'Your turn: type your questions' : 'Your turn: type your answer')
        : s.micLost ? 'Recording stopped' : s.paused ? 'Paused' : s.phase === 'listening' ? (closing ? 'Your turn: ask your questions out loud. Recording' : 'Your turn: answer out loud. Recording') : s.phase === 'uploading' ? 'Interviewer is thinking' : '';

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
          {s.interview.level && ` · ${ROLE_LEVEL_LABELS[s.interview.level]}`}
        </span>
        {/* The display toggles live here, out of the way (idea 7): one quiet menu,
            so the interview screen keeps a single main button and a few quiet ones. */}
        {practice && !oneWay && (s.phase === 'listening' || timerOn || hasLiveBox) && (
          <details class="options-menu">
            <summary class="btn-link small">Options</summary>
            <div class="options-pop">
              <label class="aid">
                <input type="checkbox" checked={showTimer} onChange={() => {
                  setShowTimer(!showTimer);
                  api.event(s.interview.id, showTimer ? 'timer_hidden' : 'timer_shown', s.turn.id);
                }} />
                <span>Show the timer</span>
              </label>
              {s.liveAvailable && (
                <label class="aid">
                  <input type="checkbox" checked={showLive} onChange={() => {
                    setShowLive(!showLive);
                    api.event(s.interview.id, showLive ? 'transcript_hidden' : 'transcript_shown', s.turn.id);
                  }} />
                  <span>Show my words as I speak</span>
                </label>
              )}
            </div>
          </details>
        )}
      </div>

      <div class={`card live-card ${recording ? 'live-card-rec' : s.paused || s.micLost ? 'live-card-paused' : ''}`}>
        <div class={`speaker speaker-${asking ? (s.voicePlaying ? 'speaking' : 'waiting') : s.paused || s.micLost ? 'paused' : s.phase}`} aria-live="polite">
          <span class="dot" aria-hidden="true" />
          {speaker}
        </div>
        {s.showQuestion && <p class="question">{s.reply ?? s.turn.prompt}</p>}
        {oneWay && !s.micLost && <OneWayPanel clock={s.oneWay} />}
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
              {ctl.canRetryAnswer && <button class="btn btn-primary" onClick={() => ctl.retryAnswer()}>Send my answer again</button>}
              <Link to={`/interviews/${s.interview.id}`} class="btn">See what was saved</Link>
              <Link to="/" class="btn">New interview</Link>
            </div>
          </ErrorBox>
        )}

        {recording && (!practice || oneWay || !hasLiveBox) && (
          <p class="muted small center-text">Recording. Short silences are fine. Press {closing ? 'Done asking' : 'Done answering'} when you finish.{closing && ' No questions? Just say so.'}</p>
        )}
        {s.phase === 'listening' && s.typed && (
          <div class="typed-answer">
            <label class="field-label" for="typed-answer">{closing ? 'Your questions (typed)' : 'Your answer (typed)'}</label>
            <textarea id="typed-answer" rows={6} value={typed} autoFocus
              placeholder={closing ? 'Type the questions you want to ask…' : 'Type your answer here…'}
              onInput={(e) => { const v = (e.target as HTMLTextAreaElement).value; setTyped(v); ctl.setTypedText(v); }} />
            <p class="muted small">Typed answer: no microphone is used, and the report has no delivery measures for it.</p>
          </div>
        )}
        {s.phase === 'listening' && practice && !oneWay && !s.typed && hasLiveBox && (!s.micLost || s.live) && (
          <div class="transcript-box">
            <div class="transcript-head">
              <span class="small muted">Live transcript {s.liveAvailable ? '(preview)' : ''}</span>
            </div>
            {s.liveAvailable
              ? showLive && <p class="transcript">{s.live || <span class="muted">{s.paused ? 'Paused.' : 'Listening… take your time. Silences are fine.'}</span>}</p>
              : <p class="muted small">{s.liveFailed ? "This browser can't show a live transcript (Chrome or Edge can). " : ''}Recording. Your answer is transcribed when you press {closing ? 'Done asking' : 'Done answering'}. Pauses are fine.</p>}
          </div>
        )}

        {practice && hintsOn && <LastAnswerTip hint={s.hint} turnId={s.turn.id} />}

        {s.micLost && <div class="alert alert-warn" role="alert">Your microphone stopped, so nothing more is being recorded. A phone call or another app may have taken it. Press {closing ? 'Done asking' : 'Done answering'} to send what you said up to here.</div>}
        {s.paused && <div class="alert alert-warn" role="status">{s.pausedAway ? 'Paused, because you left this page.' : 'Paused.'} Nothing you say is being recorded. Press Resume answer before you go on.</div>}

        <div class="live-actions">
          {s.phase === 'listening' && practice && !s.typed && (canPause || s.paused) && !oneWay && !s.micLost && (
            <button class={`btn btn-lg ${s.paused ? 'btn-primary' : ''}`} onClick={() => (s.paused ? ctl.resume() : ctl.pause())}>{s.paused ? 'Resume answer' : 'Pause'}</button>
          )}
          {s.phase === 'listening' && !practice && (
            <button class="btn btn-lg" disabled={s.repeatUsed || s.micLost} onClick={() => void ctl.repeat()}>
              {s.repeating ? 'Repeating…' : s.repeatUsed ? 'Already repeated' : 'Could you repeat that?'}
            </button>
          )}
          {s.phase === 'listening' && s.typed && (
            <button class="btn btn-primary btn-lg" disabled={!typed.trim()} onClick={() => { ctl.setTypedText(typed); void ctl.done(); }}>Send answer</button>
          )}
          {s.phase === 'listening' && !s.typed && (
            <span class="done-with-space">
              <button class={`btn btn-lg ${s.paused ? '' : 'btn-primary'}`} disabled={s.repeating || nothingYet} onClick={() => void ctl.done()}>{closing ? 'Done asking' : 'Done answering'}</button>
              {!s.paused && <span class="small muted" aria-hidden="true">or press Space</span>}
            </span>
          )}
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
              <span>End the interview now? {keptOnEnd ? 'Your answer in progress is sent and kept first. ' : ''}
                {totalOnEnd > 0 ? `You'll get a report on your ${totalOnEnd} answer${totalOnEnd > 1 ? 's' : ''}.` : 'No answers yet, so there will be no report.'}</span>
              <button class="btn btn-danger" onClick={() => void ctl.end()}>End interview</button>
              <button class="btn" onClick={() => ctl.cancelEnd()}>Keep going</button>
            </div>
          ) : (
            <button class="btn-link" onClick={() => ctl.askEnd()}>End interview</button>
          )}
        </div>
      )}

      {s.checkingIn && <CheckpointPanel interview={s.interview} onClose={() => ctl.backToInterview()} />}
    </div>
  );
}
