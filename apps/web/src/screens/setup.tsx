import { useEffect, useRef, useState } from 'preact/hooks';
import { ROLE_LEVEL_LABELS, ROLE_LEVELS, type CompetencyExtraction, type InterviewFormat, type InterviewMode, type QuestionType, type RoleLevel } from '@isim/core';
import { questionCount } from '@isim/core/labels';
import { defaultKinds, extraKinds, fitKinds, kindsIn, KINDS_FROM, planQuestionTypes, roomForKinds } from '@isim/core/question-plan';
import { OneWayNote } from '../interview/one-way.tsx';
import { api, ApiError } from '../api.ts';
import { ErrorBox, Link, Spinner, Steps, Wave } from '../components.tsx';
import { time } from '../lib/format.ts';
import { levelMeter, microphone, MicError, type MicProblem, support } from '../lib/media.ts';
import { aidOn, mobile, offersWarmUp, PRACTICE_AIDS, setAid, type PracticeAid } from '../lib/practice-aids.ts';
import { navigate } from '../router.ts';
import { useSession } from '../session.ts';
import { PostingBox } from '../setup/posting.tsx';
import { markStartedHere } from './live.tsx';
import { WarmUp } from './warmup.tsx';

type StyleId = 'practice' | 'interview' | 'one_way';

/**
 * The one question "What kind of interview?", which sets both the mode and the
 * format. One-way has a single way to run, so a mode next to it would be a
 * choice that changes nothing. Only the picked one shows its `about`.
 */
const STYLES: { id: StyleId; mode: InterviewMode; format: InterviewFormat; title: string; tagline: string; about: string | null }[] = [
  { id: 'practice', mode: 'practice', format: 'standard', title: 'Practice', tagline: 'With help, at your own pace.',
    about: 'You see each question as well as hear it, and you can pause.' },
  { id: 'interview', mode: 'interview', format: 'standard', title: 'Interview', tagline: 'Like the real thing.',
    about: 'You only hear each question, and can ask to hear it once more. No pausing, no timer and no transcript, only a warning near the end.' },
  { id: 'one_way', mode: 'practice', format: 'one_way', title: 'One-way interview', tagline: 'No interviewer. You record your answers alone.', about: null },
];

/** The kinds of questions to choose from. They say what a kind is about, never a sample question or the order: the interview should not be predictable. */
const KINDS: { id: QuestionType; title: string; about: string }[] = [
  { id: 'opener', title: 'About you', about: 'Your background, and how you introduce yourself.' },
  { id: 'motivation', title: 'Why this role', about: 'What interests you about the work.' },
  { id: 'behavioral', title: 'Your experience', about: 'Real situations you have been in. Always included.' },
  { id: 'situational', title: 'What would you do?', about: 'Made-up situations to think through on the spot.' },
  { id: 'closing', title: 'Your questions at the end', about: 'You ask the interviewer, and they answer. An extra: it doesn\'t use up a question.' },
];

/** Most main questions in one interview (MAX_QUESTIONS in the core). */
const MAX_QUESTIONS = 10;
/** The spec's two lengths (MAIN_QUESTIONS in the core), plus a number of your own. */
const LENGTHS = [
  { id: 'short', title: 'Short', questions: 3 },
  { id: 'standard', title: 'Standard', questions: 5 },
  { id: 'custom', title: 'Custom', questions: null },
] as const;
const DEFAULT_CUSTOM = 3;
/** A main question with its follow-ups takes about 3 to 7 minutes; a one-way question has none, and takes about 3. */
const minutes = (questions: number, format: InterviewFormat) =>
  format === 'one_way' ? `about ${questions * 3} min` : `about ${questions * 3}–${questions * 7} min`;

/** What a closed row says about the choice inside it, so nobody has to open it to know. */
const kindsSummary = (picked: QuestionType[] | null, questions: number) =>
  questions < KINDS_FROM ? 'Your experience'
    : !picked ? 'Picked for you'
      : KINDS.filter((k) => picked.includes(k.id)).map((k) => k.title).join(', ');
const helpSummary = (on: number, of: number) => (on === of ? 'All on' : on === 0 ? 'All off' : `${on} of ${of} on`);

type Mic = { kind: 'idle' } | { kind: 'asking' } | { kind: 'listening'; heard: boolean; quiet?: boolean } | { kind: 'error'; problem: MicProblem; message: string };

export function Setup() {
  const { me, refresh } = useSession();
  const sup = support();
  const [role, setRole] = useState('');
  /** How senior the role is, which sets how deep the questions go; '' means not said. */
  const [roleLevel, setRoleLevel] = useState<RoleLevel | ''>('');
  /** What a pasted job posting asks for; null without one. */
  const [aim, setAim] = useState<CompetencyExtraction | null>(null);
  const [reading, setReading] = useState(false);
  /** Skills of the posting that were unticked. */
  const [left, setLeft] = useState<string[]>([]);
  const [styleId, setStyleId] = useState<StyleId>('practice');
  const [length, setLength] = useState<(typeof LENGTHS)[number]['id']>('short');
  const [wanted, setWanted] = useState<number>(DEFAULT_CUSTOM);
  /** The kinds of questions ticked; null while the app picks them, which it does until the first change. */
  const [picks, setPicks] = useState<QuestionType[] | null>(null);
  const [mic, setMic] = useState<Mic>({ kind: 'idle' });
  const [level, setLevel] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** Set while the optional warm-up card is up, holding what Start was going to send. */
  const [warmup, setWarmup] = useState<{ questions?: number } | null>(null);
  const [aids, setAids] = useState(() => Object.fromEntries(PRACTICE_AIDS.map((a) => [a.id, aidOn(a.id)])) as Record<PracticeAid, boolean>);
  const stopMeter = useRef<(() => void) | null>(null);
  const loud = useRef(0);
  /** Last time's top fix, so returning users start with it in mind (idea 1). */
  const [lastFix, setLastFix] = useState<string | null>(null);

  useEffect(() => { api.topFix().then((s) => setLastFix(s.topFix)).catch(() => { /* the line above stands on its own */ }); }, []);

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
  const grader = !!me.account.grader;
  const planned = dev?.mainQuestions ?? questions;
  const style = STYLES.find((x) => x.id === styleId)!;
  const { mode, format } = style;
  const offered = KINDS.filter((k) => kindsIn(format).includes(k.id));
  // Only practice lets you choose what you are asked: the others are like the real thing, where nobody does.
  const choosing = styleId === 'practice';
  const kindsFor = (n: number) => (picks && choosing ? fitKinds(picks.filter((k) => kindsIn(format).includes(k)), n) : defaultKinds(n, format));
  const kinds = kindsFor(planned);
  const kindsFull = extraKinds(kinds).length >= roomForKinds(planned);
  const toggleKind = (id: QuestionType) => setPicks(kinds.includes(id) ? kinds.filter((k) => k !== id) : [...kinds, id]);
  const allSkills = aim?.competencies ?? [];
  const skills = choosing ? allSkills.filter((x) => !left.includes(x)) : allSkills;
  /** How many skills an interview this long can aim a question at. */
  const skillRoom = planQuestionTypes(planned, kinds, 0, Array.from({ length: planned }, (_, n) => `${n}`)).mains.filter((m) => m.competency).length;
  const helps = PRACTICE_AIDS.filter((a) => a.id !== 'transcript' || !mobile());
  const micOk = mic.kind === 'listening' && mic.heard;
  // The five-second test is offered, not required, so a returning user does not have to
  // retest on every visit (AUDIT-REFRESH U1). Start itself checks that the mic opens.
  const canStart = (grader || sup.record) && !capped && !busy && !reading;

  /** Enter in Target role: if it is the dev password, open dev mode; otherwise nothing happens. */
  const tryDev = async () => {
    if (!role.trim() || busy || reading) return;
    try {
      await api.devUnlock(role);
      stopMeter.current?.();
      await refresh();
      navigate('/dev');
    } catch { /* not the password: say nothing */ }
  };

  const startNow = async (questionsOverride?: number) => {
    setBusy(true);
    setError(null);
    try {
      const count = questionsOverride ?? questions;
      const asked = dev?.mainQuestions ?? count;
      const r = await api.start({
        targetRole: role.trim(), mode, questions: count, format, mix: choosing && picks && asked >= KINDS_FROM ? kindsFor(asked) : undefined,
        level: roleLevel || null,
        ...(aim ? { competencies: skills, roleTitle: aim.roleTitle } : {}),
      });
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
      setWarmup(null); // the message is on the setup screen
      setError(e instanceof ApiError ? e.message : 'Could not start the interview.');
      if (e instanceof ApiError && e.code === 'daily_cap') void refresh();
      setBusy(false);
    }
  };

  // The grader account's name is a label ("AI Grader"), not a person's.
  const firstName = grader ? undefined : me.account.name?.split(/\s+/)[0];
  const used = cap.exempt ? 0 : Math.max(0, cap.limit - cap.remaining);

  // No interview is created, and no question spent, behind a microphone that will not open
  // (spec check 12). Practice then offers a warm-up line, unless it is turned off; an
  // interview or a one-way starts straight away, like a real one.
  const start = async (questionsOverride?: number) => {
    if (!grader) {
      setBusy(true);
      try {
        await microphone();
      } catch (e) {
        const err = e instanceof MicError ? e : new MicError('unknown', 'The microphone could not start.');
        stopMeter.current?.();
        setMic({ kind: 'error', problem: err.problem, message: err.message });
        setError(`${err.message} Fix it, then press Start again.`);
        setBusy(false);
        return;
      }
      setError(null);
      setBusy(false);
    }
    if (format === 'standard' && !grader && offersWarmUp(mode, aids.warmup)) setWarmup({ questions: questionsOverride });
    else void startNow(questionsOverride);
  };

  if (warmup) {
    return (
      <WarmUp
        busy={busy}
        onStart={() => void startNow(warmup.questions)}
        onBack={() => setWarmup(null)}
      />
    );
  }

  return (
    <div class="setup">
      <Steps at={1} />
      <h1>{firstName ? `Ready when you are, ${firstName}.` : 'Set up your interview'}</h1>
      {/* Returning users start with last time's top fix in mind (idea 1). */}
      <p class="lead">
        {lastFix
          ? <>Last time, your top fix was: <strong>“{lastFix.replace(/[.!?]+$/, '')}”</strong>. Try it this time — the report will ask whether it worked.</>
          : 'Everything is set for a good first run, so you can just press Start.'}
      </p>
      {!grader && !sup.record && (
        <div class="alert alert-error" role="alert">
          <p><strong>This browser can't record audio.</strong> Please use a current version of Chrome, Edge, Safari or Firefox.</p>
        </div>
      )}
      {!grader && sup.record && !sup.speech && (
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
        {/* The level is a separate question, so it has its own label: the role text can be anything. */}
        <label class="field">
          <span class="field-label">How senior is it? <span class="muted" style={{ fontWeight: 400 }}>(optional)</span></span>
          <select value={roleLevel} onChange={(e) => setRoleLevel((e.target as HTMLSelectElement).value as RoleLevel | '')}>
            <option value="">Not sure</option>
            {ROLE_LEVELS.map((l) => <option key={l} value={l}>{ROLE_LEVEL_LABELS[l]}</option>)}
          </select>
          <span class="muted small" style={{ display: 'block', marginTop: '.4rem' }}>Sets how deep the questions go, and what the report expects of an answer.</span>
        </label>
        <PostingBox value={aim} reading={reading} onChange={(v) => { setAim(v); setLeft([]); }} onReading={setReading} />

        <fieldset class="field">
          <legend class="field-label"><span class="section-n">2</span>What kind of interview?</legend>
          <div class="choice-row choice-row-styles">
            {STYLES.map((x) => (
              <label key={x.id} class={`choice ${styleId === x.id ? 'choice-on' : ''}`}>
                <input type="radio" name="style" value={x.id} checked={styleId === x.id} onChange={() => setStyleId(x.id)} />
                <span class="choice-title">{x.title}</span>
                <span class="choice-sub">{x.tagline}</span>
              </label>
            ))}
          </div>
          {style.about ? <p class="muted small">{style.about}</p> : <OneWayNote />}
        </fieldset>

        <fieldset class="field">
          <legend class="field-label"><span class="section-n">3</span>How long?</legend>
          {dev?.mainQuestions ? <p>{questionCount(dev.mainQuestions)} (set in dev mode)</p> : (
            <>
              <div class="choice-row choice-row-3 length-row">
                {LENGTHS.map((l) => (
                  <label key={l.id} class={`choice ${chosen === l.id ? 'choice-on' : ''}`}>
                    <input type="radio" name="length" value={l.id} checked={chosen === l.id}
                      disabled={l.questions !== null && l.questions > most} onChange={() => setLength(l.id)} />
                    <span class="choice-title">{l.title}</span>
                    <span class="choice-sub">{l.questions === null ? `1 to ${MAX_QUESTIONS} questions` : questionCount(l.questions)}</span>
                  </label>
                ))}
                {chosen === 'custom' && (
                  <div class="stepper">
                    <button type="button" class="btn" aria-label="One question fewer" disabled={questions <= 1}
                      onClick={() => { setLength('custom'); setWanted(questions - 1); }}>−</button>
                    <output aria-live="polite">{questions}</output>
                    <button type="button" class="btn" aria-label="One question more" disabled={questions >= most}
                      onClick={() => { setLength('custom'); setWanted(questions + 1); }}>+</button>
                  </div>
                )}
              </div>
              {format === 'standard' && <p class="muted small">Each question gets 1 to 3 follow-ups, and they don't count.</p>}
            </>
          )}
        </fieldset>

        <div class="field options">
          {choosing && (
            <details class="option">
              <summary><span class="option-name">Kinds of questions</span><span class="option-value">{kindsSummary(picks && kinds, planned)}{left.length > 0 && `, ${skills.length} of ${allSkills.length} skills`}</span></summary>
              <div class="option-body">
                {planned < KINDS_FROM ? (
                  <p class="muted small">With {KINDS_FROM} or more questions you can choose the kinds. For now, they are about your experience.</p>
                ) : (
                  <>
                    <p class="muted small">We pick a good mix unless you change it here. The questions themselves stay a surprise.</p>
                    <div class="kinds">
                      {offered.map((k) => {
                        const on = kinds.includes(k.id);
                        const noRoom = !on && kindsFull;
                        return (
                          <label key={k.id} class={`kind ${on ? 'kind-on' : ''}`}>
                            <input type="checkbox" aria-label={`${k.title}: ${k.about}`} checked={on} disabled={k.id === 'behavioral' || noRoom} onChange={() => toggleKind(k.id)} />
                            <span><strong>{k.title}</strong><span class="muted small">{k.about}</span></span>
                          </label>
                        );
                      })}
                    </div>
                    {kindsFull && kinds.length < offered.length && (
                      <p class="muted small">{questionCount(planned)}, so up to {planned} kinds. Untick one, or add a question, to pick another.</p>
                    )}
                    {picks && <button type="button" class="btn-link" onClick={() => setPicks(null)}>Pick for me instead</button>}
                  </>
                )}
                {allSkills.length > 0 && (
                  <>
                    <strong>Skills from the job posting</strong>
                    <p class="muted small">
                      {skills.length > skillRoom
                        ? `${questionCount(planned)} can cover ${skillRoom} of these, starting from the top. Untick the ones you don't need to practice.`
                        : "Untick the ones you don't need to practice. They are left out of your report too."}
                    </p>
                    <div class="kinds">
                      {allSkills.map((name) => {
                        const on = !left.includes(name);
                        return (
                          <label key={name} class={`kind ${on ? 'kind-on' : ''}`}>
                            <input type="checkbox" aria-label={name} checked={on} onChange={() => setLeft(on ? [...left, name] : left.filter((x) => x !== name))} />
                            <span><strong>{name}</strong></span>
                          </label>
                        );
                      })}
                    </div>
                  </>
                )}
              </div>
            </details>
          )}
          {styleId === 'practice' && (
            <details class="option">
              <summary><span class="option-name">Help while you practice</span><span class="option-value">{helpSummary(helps.filter((a) => aids[a.id]).length, helps.length)}</span></summary>
              <div class="option-body aids">
                {helps.map((a) => (
                  <label key={a.id} class="aid">
                    <input type="checkbox" aria-label={a.label} checked={aids[a.id]}
                      onChange={(e) => { const on = e.currentTarget.checked; setAids({ ...aids, [a.id]: on }); setAid(a.id, on); }} />
                    <span>{a.label}</span>
                  </label>
                ))}
              </div>
            </details>
          )}
        </div>

        {!grader && <div class="field">
          <span class="field-label">Microphone check <span class="muted" style={{ fontWeight: 400 }}>(recommended)</span></span>
          <div class={`mic-check ${micOk ? 'mic-ok' : ''}`}>
            {mic.kind === 'idle' && (
              <>
                <button class="btn" onClick={checkMic} disabled={!sup.record}>Test my microphone</button>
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
        </div>}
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
              <strong>{style.title} · {questionCount(planned)}</strong>
              <span class="muted small">
                {minutes(planned, format)}
                {' · '}
                {cap.exempt ? (dev ? 'Dev mode: no daily limit' : grader ? 'Grader account: no daily limit' : 'Team account: no daily limit') : (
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
