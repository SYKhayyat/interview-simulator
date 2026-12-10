import { useEffect, useRef, useState } from 'preact/hooks';
import type { InterviewLength } from '@isim/core';
import { api, ApiError } from '../api.ts';
import { ErrorBox, Spinner, Wave } from '../components.tsx';
import { time } from '../lib/format.ts';
import { levelMeter, microphone, MicError, type MicProblem, support } from '../lib/media.ts';
import { navigate } from '../router.ts';
import { useSession } from '../session.ts';
import { markStartedHere } from './live.tsx';

const LENGTHS: { id: InterviewLength; title: string; questions: number; minutes: string }[] = [
  { id: 'short', title: 'Short', questions: 3, minutes: 'about 10–20 min' },
  { id: 'standard', title: 'Standard', questions: 5, minutes: 'about 20–35 min' },
];

type Mic = { kind: 'idle' } | { kind: 'asking' } | { kind: 'listening'; heard: boolean } | { kind: 'error'; problem: MicProblem; message: string };

export function Setup() {
  const { me, refresh } = useSession();
  const sup = support();
  const [role, setRole] = useState('');
  const [length, setLength] = useState<InterviewLength>('short');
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
  const micOk = mic.kind === 'listening' && mic.heard;
  const dev = me.account.dev;
  const canStart = sup.record && (micOk || !!dev?.skipMicCheck) && !capped && !busy;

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

  const start = async () => {
    setBusy(true);
    setError(null);
    try {
      const r = await api.start({ targetRole: role.trim(), length });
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
            onKeyDown={(e) => { if (e.key === 'Enter') void tryDev(); }} />
        </label>

        <div class="field">
          <span class="field-label">Interview type</span>
          <div class="pill">Behavioral</div>
        </div>

        <fieldset class="field">
          <legend class="field-label">Length</legend>
          <div class="choice-row">
            {LENGTHS.map((l) => (
              <label key={l.id} class={`choice ${length === l.id ? 'choice-on' : ''}`}>
                <input type="radio" name="length" value={l.id} checked={length === l.id} onChange={() => setLength(l.id)} />
                <strong>{l.title}</strong>
                <span>{dev?.mainQuestions ?? l.questions} questions{dev?.mainQuestions ? ' (dev)' : ''}</span>
                <span class="muted small">+ 1–2 follow-ups each, {l.minutes}</span>
              </label>
            ))}
          </div>
        </fieldset>

        <div class="field">
          <span class="field-label">Microphone check</span>
          <div class="mic-check">
            {mic.kind === 'idle' && <button class="btn" onClick={checkMic} disabled={!sup.record}>Test my microphone</button>}
            {mic.kind === 'asking' && <span><Spinner /> Waiting for permission… allow the microphone in your browser's prompt.</span>}
            {mic.kind === 'listening' && (
              <>
                <Wave level={level} bars={28} />
                <p class={mic.heard ? 'ok' : 'muted'} role="status">
                  {mic.heard ? '✓ We can hear you.' : 'Say something, like "testing, one two three"…'}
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
            : capped ? `You've used all ${cap.limit} interviews for today. Start is available again ${time(cap.resetsAt)}.`
            : `${cap.remaining} of ${cap.limit} interviews left today.`}
        </p>
        <button class="btn btn-primary btn-lg" disabled={!canStart} onClick={start}>
          {busy ? <><Spinner /> Starting…</> : capped ? `Resets ${time(cap.resetsAt)}` : 'Start interview'}
        </button>
        {!micOk && !dev?.skipMicCheck && !capped && sup.record && <p class="muted small">Run the microphone check to enable Start.</p>}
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
