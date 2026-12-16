// Watch it back: the interview played from the start, with what the measures
// found appearing as it happens — the filler words, the long silences, and at
// the end of each answer, the report's own lines about it. The point is to hear
// an answer and its coaching at the same moment, rather than in two places.
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { type AnswerFeedback, type Measures, type Word } from '@isim/core';
import { interviewLabel, turnLabels } from '@isim/core/labels';
import { api, ApiError, type InterviewView } from '../api.ts';
import { ErrorBox, Link, Loading, Spinner } from '../components.tsx';
import { dateTime } from '../lib/format.ts';

/** A silence worth showing while the answer plays. */
const LONG_SILENCE_MS = 2000;

interface Marker {
  ms: number;
  kind: 'filler' | 'silence';
  text: string;
}

/** What the measures found, placed on the recording's own clock. */
function markersOf(m: Measures | undefined, words: Word[]): Marker[] {
  const out: Marker[] = [];
  for (const f of m?.fillers ?? []) if (f.startMs != null) out.push({ ms: f.startMs, kind: 'filler', text: f.phrase });
  // Silences have no clock of their own in the measures; the word timings do.
  for (let i = 1; i < words.length; i++) {
    const gap = words[i]!.startMs - words[i - 1]!.endMs;
    if (gap >= LONG_SILENCE_MS) out.push({ ms: words[i - 1]!.endMs, kind: 'silence', text: `${(gap / 1000).toFixed(1)} s` });
  }
  return out.sort((a, b) => a.ms - b.ms);
}

export function Watch(props: { id: string }) {
  const [view, setView] = useState<InterviewView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [at, setAt] = useState(0);
  const [ms, setMs] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [chain, setChain] = useState(true);
  const audio = useRef<HTMLAudioElement | null>(null);

  useEffect(() => {
    api.view(props.id).then(setView).catch((e) => setError(e instanceof ApiError ? e.message : 'Could not load the interview.'));
  }, [props.id]);

  const answered = useMemo(() => (view?.turns ?? []).filter((t) => t.answer), [view]);
  const turn = answered[at];
  const fb = useMemo<AnswerFeedback | undefined>(
    () => (view?.report?.status === 'ready' ? view.report.answers.find((a) => a.turnId === turn?.id) : undefined),
    [view?.report, turn?.id],
  );
  const markers = useMemo(() => (turn?.answer ? markersOf(fb?.measures, turn.answer.words) : []), [turn, fb]);
  const labels = useMemo(() => turnLabels(view?.turns ?? []), [view?.turns]);
  const durationMs = turn?.answer?.durationMs ?? turn?.answer?.answerLengthMs ?? 0;
  const nearEnd = durationMs > 0 && ms >= durationMs - 400;

  // A new answer starts from its own beginning, and plays on only if the last one did.
  useEffect(() => {
    setMs(0);
    const el = audio.current;
    if (!el) return;
    el.currentTime = 0;
    if (playing) void el.play().catch(() => setPlaying(false));
  }, [at]);

  // One timer while playing: the audio element's own events are not enough because
  // the transcript and the markers both move with the playhead.
  useEffect(() => {
    if (!playing) return;
    const id = setInterval(() => {
      const el = audio.current;
      if (el) setMs(el.currentTime * 1000);
    }, 120);
    return () => clearInterval(id);
  }, [playing]);

  const next = () => {
    if (at < answered.length - 1) setAt(at + 1);
    else setPlaying(false);
  };

  if (error) return <div class="narrow"><ErrorBox message={error} /><p><Link to={`/interviews/${props.id}`}>Back to the report</Link></p></div>;
  if (!view) return <Loading label="Loading the interview…" />;
  if (!turn) {
    return (
      <div class="narrow"><div class="card"><h1>Nothing to play back</h1>
        <p>This interview has no recorded answers.</p><Link to={`/interviews/${props.id}`} class="btn">Back to the report</Link></div></div>
    );
  }

  const spoken = turn.answer!.words.filter((w) => w.endMs <= ms);
  const upcoming = turn.answer!.words.filter((w) => w.endMs > ms).slice(0, 8);
  const split = view.report?.halftime?.splitAt ?? null;

  return (
    <div class="watch">
      <div class="page-head">
        <div>
          <h1>Watch it back</h1>
          <p class="lead small muted">{interviewLabel(view.interview)} · {dateTime(view.interview.startedAt)} · {view.interview.targetRole ?? 'No target role'}</p>
        </div>
        <Link to={`/interviews/${props.id}`} class="btn">Back to the report</Link>
      </div>

      {split !== null && at === split && (
        <p class="card watch-halfway" role="status">You stopped here to check how it was going. Everything from the next answer on came after that look.</p>
      )}

      <div class="card watch-stage">
        <div class="watch-head">
          <span class="answer-label">{labels.get(turn.id) ?? 'Answer'}</span>
          <span class="small muted">{at + 1} of {answered.length}</span>
        </div>
        <p class="question">{turn.prompt}</p>

        <p class="watch-transcript">
          {spoken.map((w, i) => <span key={`s-${i}`} class="watch-word">{w.text} </span>)}
          {upcoming.map((w, i) => <span key={`u-${i}`} class="watch-word watch-next">{w.text} </span>)}
          {spoken.length === 0 && <span class="muted">Press play to hear this answer.</span>}
        </p>
        {turn.answer!.words.length === 0 && <p class="small muted">This answer has no word timings, so the words cannot follow the recording.</p>}

        <div class="watch-markers" aria-live="polite">
          {markers.filter((mk) => mk.ms <= ms).map((mk, i) => (
            <span key={`${mk.kind}-${i}`} class={`chip watch-chip watch-${mk.kind}`}>
              {mk.kind === 'filler' ? `“${mk.text}”` : `silence ${mk.text}`}
            </span>
          ))}
        </div>

        <audio ref={audio} src={turn.answer!.audioKey ? api.audioUrl(props.id, turn.id) : undefined}
          onEnded={() => { if (chain) next(); else setPlaying(false); }}
          onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)} hidden />

        <div class="watch-controls">
          <button class="btn btn-primary" onClick={() => {
            const el = audio.current;
            if (!el) return;
            if (playing) el.pause(); else void el.play().catch(() => setError('This browser could not play the recording.'));
          }}>{playing ? 'Pause' : at === 0 && ms === 0 ? 'Play the interview' : 'Play this answer'}</button>
          <label class="watch-scrub">
            <span class="small muted">{(ms / 1000).toFixed(1)} s of {(durationMs / 1000).toFixed(0)} s</span>
            <input type="range" min={0} max={Math.max(0, durationMs)} step={100} value={Math.min(ms, durationMs)}
              onInput={(e) => {
                const to = Number((e.currentTarget as HTMLInputElement).value);
                setMs(to);
                if (audio.current) audio.current.currentTime = to / 1000;
              }} />
          </label>
          <label class="inline-check small muted">
            <input type="checkbox" checked={chain} onChange={(e) => setChain((e.currentTarget as HTMLInputElement).checked)} /> Play them all
          </label>
          <button class="btn" disabled={at === 0} onClick={() => setAt(at - 1)}>Previous</button>
          <button class="btn" disabled={at >= answered.length - 1} onClick={next}>Next answer</button>
        </div>

        {nearEnd && fb && (
          <div class="watch-feedback" role="status">
            <p class="watch-score">{fb.score != null && <strong>{fb.score} / 5</strong>} {fb.note}</p>
            {fb.good && <p class="small"><strong>What worked.</strong> {fb.good}</p>}
            {fb.improve && <p class="small"><strong>What to change.</strong> {fb.improve}</p>}
            {!playing && at < answered.length - 1 && <button class="btn btn-primary" onClick={next}>Next answer</button>}
          </div>
        )}
        {nearEnd && !fb && <p class="small muted watch-feedback">No report is ready for this interview yet, so there is no coaching to show here. <Link to={`/interviews/${props.id}`}>Open the report</Link>.</p>}
        {!nearEnd && playing && <p class="small muted"><Spinner /> Playing.</p>}
      </div>
    </div>
  );
}
