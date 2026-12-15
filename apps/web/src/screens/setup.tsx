import { useEffect, useRef, useState } from 'preact/hooks';
import type { InterviewMode, QuestionType } from '@isim/core';
import { questionCount } from '@isim/core/labels';
import { defaultKinds, extraKinds, fitKinds, KINDS_FROM, planQuestionTypes, roomForKinds } from '@isim/core/question-plan';
import { api, ApiError } from '../api.ts';
import { ErrorBox, Link, Spinner, Steps, Wave } from '../components.tsx';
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

/** The kinds of questions to choose from, in the order they are asked, and the short name for the order line. */
const KINDS: { id: QuestionType; title: string; example: string; short: string }[] = [
  { id: 'opener', title: 'About yourself', example: '“Tell me a little about yourself.”', short: 'about yourself' },
  { id: 'motivation', title: 'Why this role', example: '“What draws you to this job?”', short: 'why this role' },
  { id: 'behavioral', title: 'Your stories', example: '“Tell me about a time you…” Always included.', short: 'a story' },
  { id: 'situational', title: 'What would you do?', example: '“Imagine a teammate quits just before a deadline…”', short: 'what would you do' },
  { id: 'closing', title: 'Your questions at the end', example: 'You ask the interviewer, and they answer. An extra: it doesn\'t use up a question.', short: 'your questions' },
];

/** "About yourself → a story ×2 → your questions": what the choice means, in order. */
function orderLine(mode: InterviewMode, questions: number, kinds: QuestionType[]): string {
  const { mains, closing } = planQuestionTypes(mode, questions, kinds);
  const steps: { id: QuestionType; n: number }[] = [];
  for (const id of [...mains.map((m) => m.type), ...(closing ? ['closing' as const] : [])]) {
    const last = steps[steps.length - 1];
    if (last?.id === id) last.n++; else steps.push({ id, n: 1 });
  }
  const line = steps.map((s) => `${KINDS.find((k) => k.id === s.id)!.short}${s.n > 1 ? ` ×${s.n}` : ''}`).join(' → ');
  return line.charAt(0).toUpperCase() + line.slice(1);
}

/** Most main questions in one interview (MAX_QUESTIONS in the core). */
const MAX_QUESTIONS = 10;
/** The spec's two lengths (MAIN_QUESTIONS in the core), plus a number of your own. */
const LENGTHS = [
  { id: 'short', title: 'Short', questions: 3 },
  { id: 'standard', title: 'Standard', questions: 5 },
  { id: 'custom', title: 'Custom', questions: null },
] as const;
const DEFAULT_CUSTOM = 3;
/** A main question with its follow-ups takes about 3 to 7 minutes. */
const minutes = (questions: number) => `about ${questions * 3}–${questions * 7} min`;

type Mic = { kind: 'idle' } | { kind: 'asking' } | { kind: 'listening'; heard: boolean; quiet?: boolean } | { kind: 'error'; problem: MicProblem; message: string };

export function Setup() {
  const { me, refresh } = useSession();
  const sup = support();
  const [role, setRole] = useState('');
  const [mode, setMode] = useState<InterviewMode>('practice');
  const [length, setLength] = useState<(typeof LENGTHS)[number]['id']>('short');
  const [wanted, setWanted] = useState<number>(DEFAULT_CUSTOM);
  /** The kinds of questions picked, per mode; a mode not touched keeps its default. */
  const [picks, setPicks] = useState<Partial<Record<InterviewMode, QuestionType[]>>>({});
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
      let peak = 0;
      let readings = 0;
      stopMeter.current = levelMeter(s, (l) => {
        setLevel(l);
        peak = Math.max(peak, l);
        // The microphone is recorded as it is, without the browser's automatic
        // gain, so a quiet one must still count. Two readings (~160 ms of voice
        // at 12 a second) count as heard; two seconds later, say if it was quiet.
        if (l > 0.05 && ++loud.current === 2) setMic({ kind: 'listening', heard: true });
        if (loud.current >= 2 && ++readings === 25) setMic({ kind: 'listening', heard: true, quiet: peak < 0.2 });
      });
    } catch (e) {
      const err = e instanceof MicError ? e : new MicError('unknown', 'The microphone could not start.');
      setMic({ kind: 'error', problem: err.problem, message: err.message });
    }
  };

  const cap = me.cap;
  const capped = !cap.exempt && cap.remaining <= 0;
  const most = cap.exempt ? MAX_QUESTIONS : Math.max(1, Math.min(MAX_QUESTIONS, cap.remaining));
  const preset = LENGTHS.find((l) => l.id === length)!.questions;
  // A preset longer than what is left today falls back to Custom.
  const chosen = preset !== null && preset <= most ? length : 'custom';
  const questions = chosen === 'custom' ? Math.min(wanted, most) : preset!;
  const dev = me.account.dev;
  const planned = dev?.mainQuestions ?? questions;
  const kindsFor = (n: number) => fitKinds(picks[mode] ?? defaultKinds(mode, n), n);
  const kinds = kindsFor(planned);
  const kindsFull = extraKinds(kinds).length >= roomForKinds(planned);
  const toggleKind = (id: QuestionType) => setPicks({ ...picks, [mode]: kinds.includes(id) ? kinds.filter((k) => k !== id) : [...kinds, id] });
  const micOk = mic.kind === 'listening' && mic.heard;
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
      const count = questionsOverride ?? questions;
      const asked = dev?.mainQuestions ?? count;
      const r = await api.start({ targetRole: role.trim(), mode, questions: count, mix: asked >= KINDS_FROM ? kindsFor(asked) : undefined });
      stopMeter.current?.();
      if ('dev' in r) {
        await refresh();
        navigate('/dev');
        return;
      }
      markStartedHere({ interview: r.interview, turn: r.turn });
      void refresh();
      navigate(`/interviews/${r.interview.id}/live`);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Could not start the interview.');
      if (e instanceof ApiError && e.code === 'daily_cap') void refresh();
      setBusy(false);
    }
  };

  const firstName = me.account.name?.split(/\s+/)[0];
  const used = cap.exempt ? 0 : Math.max(0, cap.limit - cap.remaining);

  return (
    <div class="setup">
      <Steps at={1} />
      <h1>{firstName ? `Ready when you are, ${firstName}.` : 'Set up your interview'}</h1>
      <p class="lead">Pick how you want to practice. The defaults are a good first run, so you can just press Start.</p>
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
          <span class="field-label"><span class="section-n">1</span>What role are you preparing for? <span class="muted" style={{ fontWeight: 400 }}>(optional)</span></span>
          <input type="text" maxLength={120} placeholder="e.g. Software intern, Product manager, Nurse" value={role}
            onInput={(e) => setRole((e.target as HTMLInputElement).value)}
            onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); if (canStart) void start(); else void tryDev(); } }} />
          <span class="muted small" style={{ display: 'block', marginTop: '.4rem' }}>Questions are tuned to the role if you give one.</span>
        </label>

        <fieldset class="field">
          <legend class="field-label"><span class="section-n">2</span>Mode</legend>
          <div class="choice-row">
            {MODES.map((m) => (
              <label key={m.id} class={`choice ${mode === m.id ? 'choice-on' : ''}`}>
                <input type="radio" name="mode" value={m.id} checked={mode === m.id} onChange={() => setMode(m.id)} />
                <span class="choice-icon" aria-hidden="true">{m.id === 'practice' ? '🌱' : '🎯'}</span>
                <span class="choice-title">{m.title}</span>
                <span class="choice-sub">{m.tagline}</span>
                <ul class="choice-points small">{m.points.map((p) => <li key={p}>{p}</li>)}</ul>
              </label>
            ))}
          </div>
          <p class="muted small">Both modes give you the same report.</p>
        </fieldset>

        <fieldset class="field">
          <legend class="field-label"><span class="section-n">3</span>Length</legend>
          {dev?.mainQuestions ? <p>{questionCount(dev.mainQuestions)} (set in dev mode)</p> : (
            <>
              <div class="choice-row choice-row-3">
                {LENGTHS.map((l) => (
                  <label key={l.id} class={`choice ${chosen === l.id ? 'choice-on' : ''}`}>
                    <input type="radio" name="length" value={l.id} checked={chosen === l.id}
                      disabled={l.questions !== null && l.questions > most} onChange={() => setLength(l.id)} />
                    <span class="choice-title">{l.title}</span>
                    <span class="choice-sub">{l.questions === null ? `1 to ${MAX_QUESTIONS} questions` : questionCount(l.questions)}</span>
                  </label>
                ))}
              </div>
              {chosen === 'custom' && (
                <div class="stepper">
                  <button type="button" class="btn" aria-label="One question fewer" disabled={questions <= 1}
                    onClick={() => { setLength('custom'); setWanted(questions - 1); }}>−</button>
                  <output aria-live="polite">{questions}</output>
                  <button type="button" class="btn" aria-label="One question more" disabled={questions >= most}
                    onClick={() => { setLength('custom'); setWanted(questions + 1); }}>+</button>
                </div>
              )}
              <p class="muted small">
                {questionCount(questions)}, {minutes(questions)}. Each question also gets 1–2 follow-ups, which don't count. An answer can run up to 10 minutes.
              </p>
            </>
          )}
        </fieldset>

        <fieldset class="field">
          <legend class="field-label"><span class="section-n">4</span>Kinds of questions</legend>
          {planned < KINDS_FROM ? (
            <p class="muted small">With {KINDS_FROM} or more questions you can choose the kinds. For now: “Tell me about a time you…”</p>
          ) : (
            <>
              <div class="kinds">
                {KINDS.map((k) => {
                  const on = kinds.includes(k.id);
                  const noRoom = !on && k.id !== 'closing' && kindsFull;
                  return (
                    <label key={k.id} class={`kind ${on ? 'kind-on' : ''}`}>
                      <input type="checkbox" checked={on} disabled={k.id === 'behavioral' || noRoom} onChange={() => toggleKind(k.id)} />
                      <span><strong>{k.title}</strong><span class="muted small">{k.example}</span></span>
                    </label>
                  );
                })}
              </div>
              {kindsFull && extraKinds(kinds).length < 3 && (
                <p class="muted small">{questionCount(planned)} have room for {roomForKinds(planned)} of these besides your stories. Untick one, or add a question, to pick another.</p>
              )}
              <p class="small" aria-live="polite"><strong>You'll get:</strong> {orderLine(mode, planned, kinds)}</p>
            </>
          )}
        </fieldset>

        <div class="field">
          <span class="field-label"><span class="section-n">5</span>Microphone check <span class="muted" style={{ fontWeight: 400 }}>(recommended)</span></span>
          <div class={`mic-check ${micOk ? 'mic-ok' : ''}`}>
            {mic.kind === 'idle' && (
              <>
                <button class="btn" onClick={checkMic} disabled={!sup.record}>🎤 Test my microphone</button>
                <span class="muted small">Takes 5 seconds. Your browser will ask for permission.</span>
              </>
            )}
            {mic.kind === 'asking' && <span><Spinner /> Waiting for permission… allow the microphone in your browser's prompt.</span>}
            {mic.kind === 'listening' && (
              <>
                <Wave level={level} bars={28} />
                <p class={mic.heard ? 'ok' : 'muted'} role="status">
                  {mic.heard ? (mic.quiet
                    ? "✓ We can hear you, but quietly. Turning up your microphone's input volume in your system's sound settings will make your recordings clearer."
                    : '✓ We can hear you.') : 'Say something, like "testing one two three". If nothing happens, speak a little louder or check the right microphone is selected.'}
                </p>
              </>
            )}
            {mic.kind === 'error' && <MicHelp problem={mic.problem} message={mic.message} onRetry={checkMic} />}
          </div>
        </div>
      </div>

      {error && <ErrorBox message={error} />}

      {!cap.exempt && cap.held > 0 && (
        <div class="alert">{questionCount(cap.held)} {cap.held === 1 ? 'is' : 'are'} kept for an interview you haven't finished. <Link to="/history">Continue or end it</Link></div>
      )}

      <div class="start-bar">
        <div class="start-summary">
          {capped ? (
            <p class="cap-out">You've used today's {cap.limit} questions. You get {cap.limit} more {time(cap.resetsAt)}.</p>
          ) : (
            <>
              <strong>{mode === 'practice' ? 'Practice' : 'Interview'} · {questionCount(questions)}</strong>
              <span class="muted small">
                {minutes(questions)}
                {' · '}
                {cap.exempt ? (dev ? 'Dev mode: no daily limit' : 'Team account: no daily limit') : (
                  <span class="quota" title={`${cap.remaining} of ${cap.limit} questions left today`}>
                    {cap.remaining} of {cap.limit} left today
                    <span class="quota-bar" aria-hidden="true"><span style={{ width: `${100 * (cap.limit - used) / Math.max(1, cap.limit)}%` }} /></span>
                  </span>
                )}
              </span>
            </>
          )}
        </div>
        <div class="start-buttons">
          {!capped && (
            <button class="btn btn-lg" disabled={!canStart} onClick={() => void start(1)} title="One question, about 90 seconds">
              Quick: 1 question
            </button>
          )}
          <button class="btn btn-primary btn-lg" disabled={!canStart} onClick={() => void start()}>
            {busy ? <><Spinner /> Starting…</> : capped ? `Resets ${time(cap.resetsAt)}` : 'Start interview →'}
          </button>
        </div>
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
      <p><strong>{props.message}</strong> Answers are spoken, so you'll need a working microphone.</p>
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
