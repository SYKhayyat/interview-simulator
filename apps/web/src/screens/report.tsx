import { useEffect, useRef, useState } from 'preact/hooks';
import type { RefObject } from 'preact';
import { aggregate, pitchWords, rewriteDelta, THRESHOLDS } from '@isim/core';
import type { AnswerFeedback, DeliverySignal, Measures, Star } from '@isim/core';
import { gradeWords, modeLabel, overallScore, questionCount, turnLabels } from '@isim/core/labels';
import { playable } from '../lib/media.ts';
import { lostMs } from '@isim/core/lost-audio';
import { api, ApiError, isStaff, type Grade, type InterviewView, type Report, type Trace, type Turn } from '../api.ts';
import { ErrorBox, Link, Loading, Spinner, Steps, Tile, Wave } from '../components.tsx';
import { PitchAndSpeed } from './prosody.tsx';
import { dateTime, duration, seconds, STATUS_LABEL, usd } from '../lib/format.ts';
import { useSession } from '../session.ts';

type ReportLoad = { kind: 'none' } | { kind: 'generating'; since: number } | { kind: 'error'; message: string; retry: boolean };


const REPORT_FAILED = 'The report could not be produced. Your interview is saved.';
const PHASE_LABEL: Record<string, string> = { reading: 'Reading your answers…', analyzing: 'Writing the feedback…', saving: 'Saving…' };
const phaseLabel = (p?: string) => PHASE_LABEL[p ?? ''] ?? 'Writing your report…';
export function ReportScreen(props: { id: string }) {
  const { me } = useSession();
  const [view, setView] = useState<InterviewView | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [rl, setRl] = useState<ReportLoad>({ kind: 'none' });
  const [progress, setProgress] = useState<{ phase: string; chars: number } | null>(null);
  const [, tick] = useState(0);
  const staff = isStaff(me.account);

  const generate = async (force: boolean) => {
    setRl({ kind: 'generating', since: Date.now() });
    setProgress({ phase: 'reading', chars: 0 });
    try {
      const report = await api.reportStream(props.id, {
        onPhase: (p) => setProgress((x) => ({ phase: p, chars: x?.chars ?? 0 })),
        onToken: (t) => setProgress((x) => ({ phase: x?.phase ?? 'analyzing', chars: (x?.chars ?? 0) + t.length })),
      }, force);
      setView((v) => (v ? { ...v, report } : v));
      setRl(report.status === 'failed'
        ? { kind: 'error', message: REPORT_FAILED, retry: true }
        : { kind: 'none' });
    } catch (e) {
      const noAnswers = e instanceof ApiError && e.code === 'conflict';
      setRl({ kind: 'error', message: e instanceof ApiError ? e.message : 'The report could not be produced.', retry: !noAnswers });
    } finally {
      setProgress(null);
    }
  };

  useEffect(() => {
    api.view(props.id).then((v) => {
      setView(v);
      if (v.interview.status !== 'in_progress' && (!v.report || v.report.status === 'failed') && v.turns.some((t) => t.answer)) {
        // A failed report waits for the retry button; regenerating on every visit would spend twice per view (AUDIT 2.6).
        if (v.report?.status === 'failed') setRl({ kind: 'error', message: REPORT_FAILED, retry: true });
        else void generate(false);
      }
    }).catch((e) => setLoadError(e instanceof ApiError ? e.message : 'Could not load the interview.'));
  }, [props.id]);

  useEffect(() => {
    if (rl.kind !== 'generating') return;
    const t = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, [rl.kind]);

  if (loadError) return <div class="narrow"><ErrorBox message={loadError} /><p><Link to="/history">Back to History</Link></p></div>;
  if (!view) return <Loading />;

  const { interview, turns, report } = view;
  const answered = turns.filter((t) => t.answer);
  const owner = interview.ownerId === me.account.id;
  const labels = turnLabels(turns);
  const overall = report?.status === 'ready' ? overallScore(report.answers) : null;

  return (
    <div class="report">
      {owner && <Steps at={3} />}
      <div class="report-head">
        <div>
          <h1>Interview report</h1>
          <p class="muted">
            {dateTime(interview.startedAt)} · {interview.targetRole ?? 'No target role'} · {modeLabel(interview.mode)}, {questionCount(interview.questions)} ·{' '}
            <span class={`status status-${interview.status}`}>{STATUS_LABEL[interview.status]}</span>
            {interview.deletedByUser && <span class="status status-deleted">Removed by user</span>}
          </p>
        </div>
        <Link to={staff && !owner ? '/team' : '/history'} class="btn">Back</Link>
      </div>

      {interview.status === 'in_progress' && owner && (
        <div class="alert">This interview is still in progress. <Link to={`/interviews/${interview.id}/live`}>Continue it</Link></div>
      )}
      {interview.status === 'failed' && (
        <div class="alert alert-error">This interview failed: {interview.failureReason ?? 'an AI service did not respond'}. It does not count toward the daily limit.</div>
      )}
      {interview.status !== 'in_progress' && answered.length === 0 && (
        <div class="alert">No answers were recorded in this interview, so there is no report.</div>
      )}

      {rl.kind === 'generating' && (
        <div class="card center-block gen-card" role="status">
          <h2>Writing your report</h2>
          <Wave active bars={20} />
          <p><strong>{phaseLabel(progress?.phase)}</strong> <span class="muted">{Math.round((Date.now() - rl.since) / 1000)} s</span></p>
          <ol class="gen-steps" aria-hidden="true">
            {GEN_STEPS.map(([key, name], k) => {
              const at = GEN_STEPS.findIndex(([x]) => x === (progress?.phase ?? 'reading'));
              return <li key={key} class={k < at ? 'gen-done' : k === at ? 'gen-on' : ''}>{k < at ? '✓ ' : ''}{name}</li>;
            })}
          </ol>
          <p class="muted small">
            {progress && progress.chars > 0 ? `${progress.chars.toLocaleString()} characters written. ` : ''}This usually takes under a minute, and longer after many questions.
          </p>
        </div>
      )}
      {rl.kind === 'error' && (
        <ErrorBox message={rl.message} onRetry={rl.retry ? () => void generate(true) : undefined} />
      )}

      {report?.status === 'ready' && rl.kind !== 'generating' && (
        <>
          {(report.verdict || overall !== null) && (
            <section class={`card verdict ${overall !== null ? 'report-hero' : ''}`}>
              {overall !== null && <ScoreRing score={overall} />}
              <div>
                <h2>How you did</h2>
                {report.band && (
                  <p class="band"><strong>{report.band.label}.</strong> <span class="muted">{report.band.reason}</span></p>
                )}
                {overall !== null && <p class="verdict-grade"><Grade score={overall} /></p>}
                {report.verdict && <p class="verdict-text">{report.verdict}</p>}
                {report.confidence && <p class="small muted">Confidence: {report.confidence.level}. {report.confidence.reason}</p>}
              </div>
            </section>
          )}

          <nav class="jump" aria-label="Jump to">
            {report.fixes.length > 0 && <a href="#fixes">What to work on</a>}
            {report.sample && <a href="#sample">A stronger answer</a>}
            <a href="#answers">Your answers</a>
            {owner && <a href="#next">Practice again</a>}
          </nav>

          <AggregatePanel answers={report.answers} />

          <section class="card fixes" id="fixes">
            <h2>Work on these {report.fixes.length === 3 ? '3 things' : ''} next</h2>
            <ol>
              {report.fixes.map((f, n) => (
                <li key={`${f.turnId}-${n}`}><a href={`#a-${f.turnId}`} class="fix-ref">{labels.get(f.turnId) ?? 'Answer'}</a> {f.text}</li>
              ))}
            </ol>
          </section>

          {report.sample && (() => {
            const sample = report.sample!;
            const original = answered.find((t) => t.id === sample.turnId)?.answer?.transcript ?? '';
            const d = original ? rewriteDelta(original, sample.text) : null;
            const changes = d ? [d.switchesToI, d.addsNumber, d.addsPlaceholder].filter(Boolean).length : 0;
            return (
              <section class="card sample" id="sample">
                <h2>Example of a strong answer to <a href={`#a-${sample.turnId}`} class="fix-ref">{labels.get(sample.turnId) ?? 'Answer'}</a></h2>
                <div class="diff">
                  {original && <div class="diff-col"><h3>You said</h3><p class="transcript">{original}</p></div>}
                  <div class="diff-col"><h3>A stronger version</h3><blockquote>{sample.text}</blockquote></div>
                </div>
                {changes > 0 && d && (
                  <ul class="small muted what-changed">
                    {d.switchesToI && <li>Switches from “we” ({d.weCount}×) to “I” for your own actions.</li>}
                    {d.addsNumber && <li>Adds a concrete number or result.</li>}
                    {d.addsPlaceholder && <li>Marks a real detail to fill in, shown in [brackets].</li>}
                  </ul>
                )}
                <p class="small muted">Replace anything in [brackets] with your own real details.</p>
              </section>
            );
          })()}

          <h2 class="section-title" id="answers">Your answers</h2>
          {answered.map((t, i) => {
            const fb = report.answers.find((a) => a.turnId === t.id);
            return <AnswerCard key={t.id} interviewId={interview.id} turn={t} fb={fb} label={labels.get(t.id)!} open={i === 0} keepsFillers={me.config.sttKeepsFillers} />;
          })}

          {owner && <Rating id={interview.id} report={report} initial={view.rating?.score ?? null} initialComment={view.rating?.comment ?? ''} />}

          {owner && (
            <section class="card next-card" id="next">
              <h2>Ready for another round?</h2>
              <p class="muted">Pick one thing from “Work on these next” and try it on a fresh question.</p>
              <div class="actions">
                <Link to="/" class="btn btn-primary btn-lg">Practice again</Link>
                <Link to="/history" class="btn btn-lg">See my history</Link>
              </div>
            </section>
          )}
        </>
      )}

      {report?.status !== 'ready' && rl.kind !== 'generating' && answered.length > 0 && (
        <>
          <h2 class="section-title">Your answers</h2>
          {answered.map((t, i) => <AnswerCard key={t.id} interviewId={interview.id} turn={t} label={labels.get(t.id)!} open={i === 0} keepsFillers={me.config.sttKeepsFillers} />)}
        </>
      )}

      {staff && <TracePanel id={interview.id} />}
    </div>
  );
}


function Player(props: { url: string; audio: RefObject<HTMLAudioElement | null> }) {
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    let made: string | null = null;
    let gone = false;
    playable(props.url).then(
      (blob) => { if (!gone) setSrc((made = URL.createObjectURL(blob))); },
      // A browser that cannot decode it gets the file as it was recorded.
      () => { if (!gone) setSrc(props.url); },
    );
    return () => { gone = true; if (made) URL.revokeObjectURL(made); };
  }, [props.url]);
  if (!src) return <p class="small muted" role="status"><Spinner /> Loading your recording…</p>;
  return <audio ref={props.audio} controls src={src} class="audio" />;
}

function AnswerCard(props: { interviewId: string; turn: Turn; fb?: AnswerFeedback; label: string; open: boolean; keepsFillers: boolean }) {
  const { turn, fb } = props;
  const a = turn.answer!;
  const m = fb?.measures;
  const audio = useRef<HTMLAudioElement>(null);
  // The recording is fetched and converted only for a card that has been opened.
  const [seen, setSeen] = useState(props.open);
  return (
    <details class="card answer" id={`a-${turn.id}`} open={props.open} onToggle={(e) => { if (e.currentTarget.open) setSeen(true); }}>
      <summary>
        <span class="answer-label">{props.label}</span>
        <span class="answer-q">{turn.prompt}</span>
        {fb?.score != null && <Grade score={fb.score} />}
      </summary>
      {fb && (
        <div class="note">
          <p>{fb.note}</p>
          {fb.quotes.length > 0 && <p class="small muted quote-intro">You said:</p>}
          {fb.quotes.map((q, n) => <blockquote key={n}>“{q}{/[.!?…]$/.test(q.trim()) ? '' : '…'}”</blockquote>)}
          {fb.good && <div class="tip tip-good"><h3>What went well</h3><p>{fb.good}</p></div>}
          {fb.improve && <div class="tip tip-improve"><h3>What to change</h3><p>{fb.improve}</p></div>}
          {fb.say && (
            <div class="tip tip-say"><h3>Try saying it like this</h3><p>“{fb.say}”</p>
              {fb.say.includes('[') && <p class="small muted">Put your own details where you see [brackets].</p>}</div>
          )}
        </div>
      )}
      {fb?.star && <StarRow star={fb.star} label="Answer structure" />}
      {fb?.signals && fb.signals.length > 0 && <div class="signals">{fb.signals.map((s) => <Signal key={s.kind} s={s} />)}</div>}
      {a.timedOut && <p class="small muted">This answer reached the time limit and was sent automatically.</p>}
      {lostMs(a.lostAudio) >= 1000 && <p class="small muted">About {Math.round(lostMs(a.lostAudio) / 1000)} seconds of this recording were lost: the microphone sent no sound at all. Gaps in the transcript there are not yours, and they are not counted against you.</p>}
      {m && <Flags m={m} />}
      {m && <MeasureTiles m={m} keepsFillers={props.keepsFillers} />}
      {a.audioKey && seen && <Player url={api.audioUrl(props.interviewId, turn.id)} audio={audio} />}
      {a.audioKey && a.words.length > 0 && <PitchAndSpeed url={api.audioUrl(props.interviewId, turn.id)} words={a.words} audio={audio} />}
      <div class="transcript-details">
        <h3>Transcript</h3>
        <p class="transcript">{m ? highlight(a.transcript, m) : a.transcript}</p>
      </div>
      {turn.reply && (
        <div class="transcript-details">
          <h3>The interviewer's answer</h3>
          <p class="transcript">{turn.reply}</p>
        </div>
      )}
    </details>
  );
}

/** "Almost there · 3 / 5". The words carry the meaning, so color is only an extra. */
const GEN_STEPS = [['reading', 'Reading answers'], ['analyzing', 'Writing feedback'], ['saving', 'Saving']] as const;

/** The overall score out of 5 as a ring, coloured by its grade. */
function ScoreRing(props: { score: number }) {
  const g = gradeWords(props.score);
  const r = 52;
  const c = 2 * Math.PI * r;
  return (
    <div class={`ring ring-${g.level}`} role="img" aria-label={`${props.score} out of 5, ${g.label}`}>
      <svg viewBox="0 0 132 132" aria-hidden="true">
        <circle class="ring-track" cx="66" cy="66" r={r} />
        <circle class="ring-val" cx="66" cy="66" r={r} stroke-dasharray={c} stroke-dashoffset={c * (1 - Math.max(0, Math.min(5, props.score)) / 5)} />
      </svg>
      <div class="ring-text" aria-hidden="true"><b>{props.score}</b><span>out of 5</span></div>
    </div>
  );
}

function Grade(props: { score: number }) {
  const g = gradeWords(props.score);
  return <span class={`grade grade-${g.level}`}>{g.label} <span class="grade-score">{props.score} / 5</span></span>;
}

function Flags(props: { m: Measures }) {
  const f = props.m.flags;
  const names = [f.fillers && 'fillers', f.tooShort && 'short', f.tooLong && 'long', f.slowStart && 'slow start', f.rambling && 'rambling',
    f.tooFast && 'fast', f.tooSlow && 'slow', f.longPause && 'long pause', f.repeats && 'repeats'].filter(Boolean);
  if (!names.length) return null;
  return <span class="flags">{names.map((n) => <span key={n} class="chip">⚑ {n}</span>)}</span>;
}

function lengthNote({ flags, expectedLength: e, wordCount }: Measures): string {
  // Reports made before lengths were judged per question used fixed limits.
  if (e === undefined) return flags.tooShort ? 'Under 30 s' : flags.tooLong ? 'Over 2 min' : '30 s – 2 min is the target';
  const said = wordCount != null ? `${wordCount} words · ` : '';
  // Since analyzer-v7 the length is judged in words; older reports carry seconds.
  const target = e?.minWords != null && e.maxWords != null ? `${e.minWords} – ${e.maxWords} words`
    : e?.minWords != null ? `at least ${e.minWords} words` : e?.maxWords != null ? `up to ${e.maxWords} words`
    : e?.minMs != null && e.maxMs != null ? `${duration(e.minMs)} – ${duration(e.maxMs)}`
    : e?.minMs != null ? `at least ${duration(e.minMs)}` : e?.maxMs != null ? `up to ${duration(e.maxMs)}` : null;
  const floor = flags.tooShort && !target ? `Under ${THRESHOLDS.minAnswerMs / 1000} s is always short` : null;
  if (!target) return floor ?? `${said}No set length for this question`;
  return `${said}${flags.tooShort ? 'Short for this question: ' : flags.tooLong ? 'Long for this question: ' : 'Suits this question: '}${target}`;
}

function MeasureTiles(props: { m: Measures; keepsFillers: boolean }) {
  const { m } = props;
  return (
    <div class="tiles">
      <Tile label="Filler words" flagged={m.flags.fillers}
        value={props.keepsFillers ? m.fillerCount : 'n/a'}
        sub={props.keepsFillers
          ? (m.fillerPerMinute != null ? `${m.fillerPerMinute.toFixed(1)} per min${m.fillers.length ? ` · ${topFillers(m)}` : ''}` : '—')
          : 'This transcriber removes fillers'} />
      <Tile label="Answer length" flagged={m.flags.tooShort || m.flags.tooLong} value={duration(m.answerLengthMs)}
        sub={lengthNote(m)} />
      <Tile label="Rambling" flagged={m.rambling.flagged} value={m.rambling.flagged ? 'Yes' : 'No'}
        sub={m.rambling.flagged ? (m.rambling.quote ? `“${m.rambling.quote}”` : m.rambling.reason ?? '') : 'Reached a result'} />
      <Tile label="Time to start" flagged={m.flags.slowStart} value={seconds(m.timeToStartMs)}
        sub={m.flags.slowStart ? 'Over 10 s, a short pause is fine' : 'From the question to your first word'} />
      {m.wordsPerMinute != null && (
        <Tile label="Pace" flagged={m.flags.tooFast || m.flags.tooSlow} value={`${m.wordsPerMinute} wpm`}
          sub={m.flags.tooFast ? `Very fast, over ${THRESHOLDS.fastWordsPerMinute}` : m.flags.tooSlow ? `Very slow, under ${THRESHOLDS.slowWordsPerMinute}`
            : 'Pace only matters at the extremes'} />
      )}
      {m.pauses && (
        <Tile label="Pauses" flagged={m.flags.longPause} value={m.pauses.length}
          sub={m.pauses.length ? longestPause(m.pauses) : 'No silence of 2 s or more'} />
      )}
      {m.repeats && (
        <Tile label="Repeats" flagged={m.flags.repeats} value={m.repeats.length}
          sub={m.repeats.length ? m.repeats.slice(0, 3).map((r) => `“${r} ${r}”`).join(', ') : 'No doubled words'} />
      )}
    </div>
  );
}

function longestPause(pauses: NonNullable<Measures['pauses']>): string {
  const p = pauses.reduce((a, b) => (b.ms > a.ms ? b : a));
  return `Longest ${Math.round(p.ms / 1000)} s, after “${p.after}”`;
}

function topFillers(m: Measures): string {
  const c = new Map<string, number>();
  for (const f of m.fillers) c.set(f.phrase, (c.get(f.phrase) ?? 0) + 1);
  return [...c].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([p, n]) => `“${p}” ×${n}`).join(', ');
}

function highlight(text: string, m: Measures) {
  const hits = [...m.fillers].filter((f) => f.offset >= 0).sort((a, b) => a.offset - b.offset);
  const out: (string | preact.JSX.Element)[] = [];
  let at = 0;
  for (const h of hits) {
    if (h.offset < at) continue;
    const len = text.slice(h.offset).toLowerCase().startsWith(h.phrase) ? h.phrase.length : (text.slice(h.offset).match(/^\S+/)?.[0].length ?? 0);
    out.push(text.slice(at, h.offset), <mark title="filler">{text.slice(h.offset, h.offset + len)}</mark>);
    at = h.offset + len;
  }
  out.push(text.slice(at));
  return out;
}

function Rating(props: { id: string; report: Report; initial: number | null; initialComment: string }) {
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

/** Team view extras: every AI call with cost and timing, and the client timeline. */
function TracePanel(props: { id: string }) {
  const [trace, setTrace] = useState<Trace | null>(null);
  const [error, setError] = useState<string | null>(null);
  const ref = useRef<HTMLDetailsElement>(null);
  useEffect(() => { api.trace(props.id).then(setTrace).catch((e) => setError(e instanceof ApiError ? e.message : 'Could not load the trace.')); }, [props.id]);
  if (error) return <ErrorBox message={error} />;
  if (!trace) return <Loading label="Loading AI call log…" />;
  const total = trace.aiCalls.reduce((s, c) => s + (c.costUsd ?? 0), 0);
  return (
    <section class="card trace">
      <h2>Team: trace</h2>
      <p class="muted small">
        Owner {trace.owner.name} ({trace.owner.email}) · {trace.aiCalls.length} AI calls · {usd(total)} ·
        strategies {trace.interview.strategies.interviewer} / {trace.interview.strategies.stt} / {trace.interview.strategies.analyzer ?? '—'} ·{' '}
        <a href={`/api/team/interviews/${trace.interview.id}/trace`} target="_blank" rel="noopener">raw JSON</a>
      </p>
      <div class="table-wrap">
        <table class="table">
          <thead><tr><th>Step</th><th>Model</th><th>Prompt</th><th>Time</th><th>Cost</th><th>Result</th></tr></thead>
          <tbody>
            {trace.aiCalls.map((c) => (
              <tr key={c.id} class={c.error ? 'row-error' : ''}>
                <td>{c.step}</td><td>{c.provider}/{c.model}</td><td>{c.promptVersion ?? '—'}</td>
                <td>{(c.ms / 1000).toFixed(1)} s</td><td>{usd(c.costUsd)}</td>
                <td>
                  <details><summary>{c.error ? `Error: ${c.error.slice(0, 60)}` : 'OK'}</summary>
                    <pre class="pre"><b>Input</b>{'\n'}{c.input}{'\n\n'}<b>Output</b>{'\n'}{c.output}</pre>
                  </details>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <TeamGrades trace={trace} onSaved={(g) => setTrace((t) => (t ? { ...t, grades: [...t.grades, g] } : t))} />
      <details ref={ref} class="events">
        <summary>Timeline ({trace.events.length} events)</summary>
        <ul class="small">
          {trace.events.map((e) => <li key={e.id}><code>{new Date(e.at).toLocaleTimeString()}</code> {e.type}</li>)}
        </ul>
      </details>
    </section>
  );
}

/** The team's own grades: rambling and quality per answer, quality for the whole interview. */
function TeamGrades(props: { trace: Trace; onSaved: (g: Grade) => void }) {
  const { trace } = props;
  const labels = turnLabels(trace.turns);
  const team = trace.grades.filter((g) => g.source === 'team');
  return (
    <div class="team-grades">
      <h3>Team grades</h3>
      <p class="muted small">The newest grade counts. The offline eval compares the analyzer's rambling flags with yours.</p>
      {trace.turns.filter((t) => t.answer).map((t) => (
        <GradeForm key={t.id} id={trace.interview.id} label={labels.get(t.id)!} title={t.prompt} target={{ kind: 'turn', turnId: t.id }} rambling
          grades={team.filter((g) => g.target.kind === 'turn' && g.target.turnId === t.id)} onSaved={props.onSaved} />
      ))}
      <GradeForm id={trace.interview.id} label="Whole interview" target={{ kind: 'interview' }}
        grades={team.filter((g) => g.target.kind === 'interview')} onSaved={props.onSaved} />
    </div>
  );
}

function GradeForm(props: {
  id: string; label: string; title?: string; target: Grade['target']; rambling?: boolean; grades: Grade[]; onSaved: (g: Grade) => void;
}) {
  const [rambling, setRambling] = useState('');
  const [quality, setQuality] = useState('');
  const [comment, setComment] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const value = (e: Event) => (e.target as HTMLInputElement | HTMLSelectElement).value;

  const save = async () => {
    setBusy(true);
    setErr(null);
    const note = comment.trim() || undefined;
    try {
      const send = async (metric: string, score?: number, text?: string) =>
        props.onSaved((await api.grade(props.id, { target: props.target, metric, score, comment: text })).grade);
      if (rambling) { await send('rambling', Number(rambling)); setRambling(''); }
      if (quality || note) { await send('quality', quality ? Number(quality) : undefined, note); setQuality(''); setComment(''); }
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : 'Could not save the grade.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <fieldset class="field">
      <legend title={props.title}>{props.label}</legend>
      {props.rambling && (
        <label class="small">Rambling{' '}
          <select value={rambling} onChange={(e) => setRambling(value(e))}>
            <option value="">—</option><option value="1">Yes</option><option value="0">No</option>
          </select>
        </label>
      )}{' '}
      <label class="small">Quality{' '}
        <select value={quality} onChange={(e) => setQuality(value(e))}>
          <option value="">—</option>
          {[1, 2, 3, 4, 5].map((n) => <option key={n} value={n}>{n}</option>)}
        </select>
      </label>{' '}
      <input type="text" aria-label={`Comment on ${props.label}`} placeholder="Comment (optional)" maxLength={2000} value={comment} onInput={(e) => setComment(value(e))} />{' '}
      <button class="btn btn-sm" disabled={busy || !(rambling || quality || comment.trim())} onClick={() => void save()}>
        {busy ? 'Saving…' : 'Save grade'}
      </button>
      {props.grades.length > 0 && (
        <ul class="small muted">
          {props.grades.map((g) => (
            <li key={g.id}>
              {dateTime(g.createdAt)}: {g.metric} {g.metric === 'rambling' ? (g.score ? 'yes' : 'no') : g.score ?? ''}{g.comment ? ` — ${g.comment}` : ''}
            </li>
          ))}
        </ul>
      )}
      {err && <p class="error-text" role="alert">{err}</p>}
    </fieldset>
  );
}

/** Whole-interview measures (idea 2): habits across every answer, not nine flags each. */
function AggregatePanel(props: { answers: AnswerFeedback[] }) {
  const a = aggregate(props.answers);
  if (a.answers === 0) return null;
  const flag = (k: string) => (a.flagged[k] ?? 0) > 0;
  return (
    <section class="card aggregate">
      <h2>Across the interview</h2>
      <div class="tiles">
        <Tile label="Filler words" flagged={flag('fillers')} value={a.fillerPerMinute != null ? `${a.fillerPerMinute}/min` : '—'} sub={`${a.fillerCount} in total`} />
        <Tile label="Typical answer" flagged={flag('tooLong') || flag('tooShort')} value={duration(a.medianAnswerLengthMs)} sub="the right length depends on the question" />
        {a.medianWpm != null && <Tile label="Pace" flagged={flag('tooFast') || flag('tooSlow')} value={`${a.medianWpm} wpm`} sub={a.wpmRange ? `${a.wpmRange[0]}–${a.wpmRange[1]} across answers` : undefined} />}
        {a.medianTimeToStartMs != null && <Tile label="Time to start" flagged={flag('slowStart')} value={seconds(a.medianTimeToStartMs)} sub="before your first word" />}
        <Tile label="Pauses" flagged={flag('longPause')} value={a.pauses} sub={a.longestPauseMs ? `longest ${Math.round(a.longestPauseMs / 1000)} s` : 'none over 2 s'} />
        {a.pitchRangeST != null && <Tile label="Voice variety" flagged={a.pitchRangeST < 2} value={pitchWords(a.pitchRangeST)} sub="how much your voice rose and fell" />}
      </div>
      {a.star && <StarRow star={a.star} label="Answer structure across the interview" />}
      {a.delivery.length > 0 && (
        <div class="delivery-read">
          <h3>How you sounded</h3>
          {a.delivery.map((s) => <Signal key={`${s.kind}-${s.label}`} s={s} />)}
        </div>
      )}
    </section>
  );
}

const STAR_ELEMENTS: [string, 'situation' | 'task' | 'action' | 'result'][] = [
  ['Situation', 'situation'], ['Task', 'task'], ['Action', 'action'], ['Result', 'result'],
];

/** S T A R shown as four scores out of 3, the missing ones called out. */
function StarRow(props: { star: Star; label: string }) {
  return (
    <div class="star-row">
      <span class="small muted">{props.label}</span>
      <div class="star-items">
        {STAR_ELEMENTS.map(([name, key]) => {
          const v = props.star[key];
          return (
            <span class={`star-item ${v <= 1 ? 'star-missing' : ''}`} key={key} title={`${name}: ${v}/3`}>
              <b>{name[0]}</b> {v}/3
            </span>
          );
        })}
      </div>
    </div>
  );
}

function Signal(props: { s: DeliverySignal }) {
  const { s } = props;
  return (
    <div class={`signal signal-${s.kind}`}>
      <strong>{s.label}.</strong> <span class="muted">{s.detail}</span>
      <p class="small">{s.drill}</p>
    </div>
  );
}
