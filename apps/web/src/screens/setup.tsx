import { useEffect, useRef, useState } from 'preact/hooks';
import type { InterviewMode } from '@isim/core';
import { questionCount } from '@isim/core/labels';
import { api, ApiError } from '../api.ts';
import { ErrorBox, Link, Spinner, Wave } from '../components.tsx';
import { time } from '../lib/format.ts';
import { levelMeter, microphone, MicError, type MicProblem, support } from '../lib/media.ts';
import { navigate } from '../router.ts';
import { useSession } from '../session.ts';
import { markStartedHere } from './live.tsx';

const MODES: { id: InterviewMode; title: string; tagline: string; points: string[] }[] = [
  { id: 'practice', title: 'Practice', tagline: 'Learn at your own pace.', points: [
    'You see each question as well as hear it',
    'You can skip the reading',
    'You can pause your answer and come back to it',
    'Timer and live transcript, which you can hide',
  ] },
  { id: 'interview', title: 'Interview', tagline: 'Like the real thing.', points: [
    'You only hear each question',
    'No skipping the reading',
    'No pausing once you start to answer',
    'No timer or transcript, only a warning near the end',
    'You can ask to hear each question once more',
  ] },
];

/** Most main questions in one interview (MAX_QUESTIONS in the core). */
const MAX_QUESTIONS = 10;
const DEFAULT_QUESTIONS = 3;
/** A main question with its follow-ups takes about 3 to 7 minutes. */
const minutes = (questions: number) => `about ${questions * 3}–${questions * 7} min`;

type Mic = { kind: 'idle' } | { kind: 'asking' } | { kind: 'listening'; heard: boolean } | { kind: 'error'; problem: MicProblem; message: string };

export function Setup() {
  const { me, refresh } = useSession();
  const sup = support();
  const [role, setRole] = useState('');
  const [mode, setMode] = useState<InterviewMode>('practice');
  const [wanted, setWanted] = useState(DEFAULT_QUESTIONS);
  const [mic, setMic] = useState<Mic>({ kind: 'idle' });
  const [level, setLevel] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const stopMeter = useRef<(() => void) | null>(null);
  const loud = useRef(0);

  useEffect(() => () => stopMeter.current?.(), []);

  const checkMic = async () => {
    setMic({ kind: 'asking' });
    try {
      const s = await microphone();
      stopMeter.current?.();
      loud.current = 0;
      setMic({ kind: 'listening', heard: false });
      stopMeter.current = levelMeter(s, (l) => {
        setLevel(l);
        // Two loud readings (~160 ms of voice at 12 per second) count as heard.
        if (l > 0.12 && ++loud.current === 2) setMic({ kind: 'listening', heard: true });
      });
    } catch (e) {
      const err = e instanceof MicError ? e : new MicError('unknown', 'The microphone could not start.');
      setMic({ kind: 'error', problem: err.problem, message: err.message });
    }
  };

  const cap = me.cap;
  const capped = !cap.exempt && cap.remaining <= 0;
  const most = cap.exempt ? MAX_QUESTIONS : Math.max(1, Math.min(MAX_QUESTIONS, cap.remaining));
  const questions = Math.min(wanted, most);
  const micOk = mic.kind === 'listening' && mic.heard;
  const dev = me.account.dev;
  // A tested mic is offered, not required: permission is asked when the first answer records,
  // so a returning user does not have to retest on every visit (AUDIT-REFRESH U1).
  const canStart = sup.record && !capped && !busy;

  /** Enter in Target role: if it is the dev password, open dev mode; otherwise nothing happens. */
  const tryDev = async () => {
    if (!role.trim() || busy) return;
    try {
      await api.devUnlock(role);
      stopMeter.current?.();
      await refresh();
      navigate('/dev');
    } catch { /* not the password: say nothing */ }
  };

  const start = async (questionsOverride?: number) => {
    setBusy(true);
    setError(null);
    try {
      const r = await api.start({ targetRole: role.trim(), mode, questions: questionsOverride ?? questions });
      stopMeter.current?.();
      if ('dev' in r) {
        await refresh();
        navigate('/dev');
        return;
      }
      markStartedHere(r.interview.id);
      void refresh();
      navigate(`/interviews/${r.interview.id}/live`);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Could not start the interview.');
      if (e instanceof ApiError && e.code === 'daily_cap') void refresh();
      setBusy(false);
    }
  };

  return (
    <div class="setup">
      <h1>Set up your interview</h1>
      {!sup.record && (
        <div class="alert alert-error" role="alert">
          <p><strong>This browser can't record audio.</strong> Please use a current version of Chrome, Edge, Safari or Firefox.</p>
        </div>
      )}
      {sup.record && !sup.speech && (
        <div class="alert">This browser can't speak the questions aloud; they will be shown as text.</div>
      )}

      <div class="card">
        <label class="field">
          <span class="field-label">Target role <span class="muted">(optional)</span></span>
          <input type="text" maxLength={120} placeholder="e.g. Software intern" value={role}
            onInput={(e) => setRole((e.target as HTMLInputElement).value)}
            onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); if (canStart) void start(); else void tryDev(); } }} />
        </label>

        <div class="field">
          <span class="field-label">Interview type</span>
          <p class="muted">Behavioral. Every interview uses behavioral questions.</p>
        </div>

        <fieldset class="field">
          <legend class="field-label">Mode</legend>
          <div class="choice-row">
            {MODES.map((m) => (
              <label key={m.id} class={`choice ${mode === m.id ? 'choice-on' : ''}`}>
                <input type="radio" name="mode" value={m.id} checked={mode === m.id} onChange={() => setMode(m.id)} />
                <strong>{m.title}</strong>
                <span>{m.tagline}</span>
                <ul class="choice-points small">{m.points.map((p) => <li key={p}>{p}</li>)}</ul>
              </label>
            ))}
          </div>
          <p class="muted small">Both modes ask the same kind of questions and give you the same report.</p>
        </fieldset>

        <div class="field" role="group" aria-labelledby="questions-label">
          <span class="field-label" id="questions-label">Number of questions</span>
          {dev?.mainQuestions ? <p>{questionCount(dev.mainQuestions)} (set in dev mode)</p> : (
            <div class="stepper">
              <button class="btn" aria-label="One question fewer" disabled={questions <= 1} onClick={() => setWanted(questions - 1)}>−</button>
              <output aria-live="polite">{questions}</output>
              <button class="btn" aria-label="One question more" disabled={questions >= most} onClick={() => setWanted(questions + 1)}>+</button>
              <span class="muted small">{minutes(questions)}. Each question also gets 1–2 follow-ups, which don't count.</span>
            </div>
          )}
        </div>

        <div class="field">
          <span class="field-label">Microphone check</span>
          <div class="mic-check">
            {mic.kind === 'idle' && <button class="btn" onClick={checkMic} disabled={!sup.record}>Test my microphone</button>}
            {mic.kind === 'asking' && <span><Spinner /> Waiting for permission… allow the microphone in your browser's prompt.</span>}
            {mic.kind === 'listening' && (
              <>
                <Wave level={level} bars={28} />
                <p class={mic.heard ? 'ok' : 'muted'} role="status">
                  {mic.heard ? '✓ We can hear you.' : 'Say something, like "testing one two three". If nothing happens, speak a little louder or check the right microphone is selected.'}
                </p>
              </>
            )}
            {mic.kind === 'error' && <MicHelp problem={mic.problem} message={mic.message} onRetry={checkMic} />}
          </div>
        </div>
      </div>

      {error && <ErrorBox message={error} />}

      <div class="start-row">
        <p class={`muted ${capped ? 'cap-out' : ''}`}>
          {cap.exempt ? (dev ? 'Dev mode: no daily limit.' : 'Team account: no daily limit.')
            : capped ? `You have no questions left today (${cap.limit} a day). You get ${cap.limit} more ${time(cap.resetsAt)}.`
            : `${cap.remaining} of ${questionCount(cap.limit)} left today.`}
        </p>
        {!cap.exempt && cap.held > 0 && (
          <p class="muted small">{questionCount(cap.held)} {cap.held === 1 ? 'is' : 'are'} kept for an interview you haven't finished. <Link to="/history">Continue or end it</Link></p>
        )}
        <button class="btn btn-primary btn-lg" disabled={!canStart} onClick={() => void start()}>
          {busy ? <><Spinner /> Starting…</> : capped ? `Resets ${time(cap.resetsAt)}` : 'Start interview'}
        </button>
        {!capped && (
          <button class="btn btn-lg" disabled={!canStart} onClick={() => void start(1)} title="One question, about 90 seconds">
            Quick practice (1 question)
          </button>
        )}
        {!micOk && !dev?.skipMicCheck && !capped && sup.record && <p class="muted small">You can start now; testing the microphone first is recommended.</p>}
      </div>
    </div>
  );
}

function MicHelp(props: { problem: MicProblem; message: string; onRetry: () => void }) {
  const ua = navigator.userAgent;
  const safari = /Safari/.test(ua) && !/Chrome|Chromium|Edg/.test(ua);
  const firefox = /Firefox/.test(ua);
  return (
    <div class="alert alert-error" role="alert">
      <p><strong>{props.message}</strong> The interview can't start without a working microphone.</p>
      {props.problem === 'blocked' && (
        <ol class="small">
          {safari ? <li>Open <strong>Safari → Settings for This Website</strong> (or the <strong>aA</strong> menu on iPhone) and set Microphone to <strong>Allow</strong>.</li>
            : firefox ? <li>Click the microphone icon with a slash in the address bar and remove the block.</li>
            : <li>Click the icon at the left of the address bar, then set <strong>Microphone</strong> to <strong>Allow</strong>.</li>}
          <li>On a Mac, also check <strong>System Settings → Privacy &amp; Security → Microphone</strong> for your browser.</li>
          <li>Then press <strong>Try again</strong> (reload the page if nothing changes).</li>
        </ol>
      )}
      {props.problem === 'missing' && <p class="small">Plug in or turn on a microphone or headset, then try again.</p>}
      {props.problem === 'in_use' && <p class="small">Close other apps that use the microphone (Zoom, Teams, another tab), then try again.</p>}
      {props.problem === 'insecure' && <p class="small">Open this site with an https:// address.</p>}
      <button class="btn" onClick={props.onRetry}>Try again</button>
    </div>
  );
}
