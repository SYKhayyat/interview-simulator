// Watch it back: the interview played from the start, with what the measures
// found appearing as it happens — the filler words, the long silences, and at
// the end of each answer, the report's own lines about it. The point is to hear
// an answer and its coaching at the same moment, rather than in two places.
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import type { AnswerFeedback } from '@isim/core';
import { interviewLabel, turnLabels } from '@isim/core/labels';
import { api, ApiError, type InterviewView } from '../api.ts';
import { ErrorBox, Link, Loading, Spinner } from '../components.tsx';
import { dateTime } from '../lib/format.ts';
import { playable } from '../lib/media.ts';
import { coachingMs, markersOf, startPoint } from '../lib/playback.ts';
import { useSession } from '../session.ts';

export function Watch(props: { id: string }) {
  const { me } = useSession();
  const [view, setView] = useState<InterviewView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [at, setAt] = useState(0);
  const [ms, setMs] = useState(0);
  const [src, setSrc] = useState<string | null>(null);
  /** The recording's real length, once the browser knows it. */
  const [lengthMs, setLengthMs] = useState<number | null>(null);
  const [playing, setPlaying] = useState(false);
  const [ended, setEnded] = useState(false);
  /** The answer is over and its coaching is up; the next one plays when the reading time runs out. */
  const [holding, setHolding] = useState(false);
  const [playError, setPlayError] = useState(false);
  const [chain, setChain] = useState(true);
  const audio = useRef<HTMLAudioElement | null>(null);
  /** What the next recording does once it has loaded: where it starts, and whether it plays. */
  const onLoad = useRef({ ms: 0, play: false });

  useEffect(() => {
    api.view(props.id).then((v) => {
      const from = startPoint(location.search, v.turns.filter((t) => t.answer).map((t) => t.id));
      onLoad.current = { ms: from.ms, play: false };
      setAt(from.at);
      setMs(from.ms);
      setView(v);
    }).catch((e) => setError(e instanceof ApiError ? e.message : 'Could not load the interview.'));
  }, [props.id]);

  const answered = useMemo(() => (view?.turns ?? []).filter((t) => t.answer), [view]);
  const turn = answered[at];
  const recorded = !!turn?.answer?.audioKey;
  const last = at >= answered.length - 1;
  const fb = useMemo<AnswerFeedback | undefined>(
    () => (view?.report?.status === 'ready' ? view.report.answers.find((a) => a.turnId === turn?.id) : undefined),
    [view?.report, turn?.id],
  );
  const markers = useMemo(
    () => (turn?.answer ? markersOf(fb?.measures, turn.answer.words, me.config.sttKeepsFillers) : []),
    [turn, fb, me.config.sttKeepsFillers],
  );
  const labels = useMemo(() => turnLabels(view?.turns ?? []), [view?.turns]);
  const durationMs = lengthMs ?? turn?.answer?.durationMs ?? turn?.answer?.answerLengthMs ?? 0;
  const over = ended || (durationMs > 0 && ms >= durationMs - 400);

  const go = (to: number, play: boolean) => {
    if (to < 0 || to >= answered.length) return;
    audio.current?.pause();
    onLoad.current = { ms: 0, play };
    setAt(to);
    setMs(0);
    setPlaying(false);
    setEnded(false);
    setHolding(false);
    setPlayError(false);
  };

  // As in the report, the recording is converted first: as it was recorded it has
  // no length and cannot be moved through.
  useEffect(() => {
    setSrc(null);
    setLengthMs(null);
    if (!turn) return;
    // Nothing to hear for this one: its coaching still has its turn.
    if (!recorded) {
      if (onLoad.current.play) { setEnded(true); setHolding(true); }
      return;
    }
    let made: string | null = null;
    let gone = false;
    const url = api.audioUrl(props.id, turn.id);
    playable(url).then(
      (blob) => { if (!gone) setSrc((made = URL.createObjectURL(blob))); },
      () => { if (!gone) setSrc(url); },
    );
    return () => { gone = true; if (made) URL.revokeObjectURL(made); };
  }, [props.id, turn?.id, recorded]);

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

  // Between two answers the coaching gets its reading time. Anything the person
  // does (pause, scrub, another answer, leaving) ends the wait.
  useEffect(() => {
    if (!holding || last) return;
    const id = setTimeout(() => go(at + 1, true), fb ? coachingMs(fb.note, fb.good, fb.improve) : 1200);
    return () => clearTimeout(id);
  }, [holding, at, last, fb]);

  const play = () => {
    setHolding(false);
    void audio.current?.play().catch(() => setPlayError(true));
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
        <p class="card watch-halfway" role="status">You checked how it was going just before this answer. Everything from this answer on came after that look.</p>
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
          {spoken.length === 0 && <span class="muted">{recorded ? 'Press play to hear this answer.' : 'There is no recording of this answer.'}</span>}
        </p>
        {turn.answer!.words.length === 0 && <p class="small muted">This answer has no word timings, so the words cannot follow the recording.</p>}

        <div class="watch-markers" aria-live="polite">
          {markers.filter((mk) => mk.ms <= ms).map((mk, i) => (
            <span key={`${mk.kind}-${i}`} class={`chip watch-chip watch-${mk.kind}`}>
              {mk.kind === 'filler' ? `“${mk.text}”` : `silence ${mk.text}`}
            </span>
          ))}
        </div>

        {src && (
          <audio key={src} ref={audio} src={src} hidden
            onLoadedMetadata={(e) => {
              const el = e.currentTarget;
              if (Number.isFinite(el.duration)) setLengthMs(el.duration * 1000);
              const { ms: from, play: start } = onLoad.current;
              onLoad.current = { ms: 0, play: false };
              if (from > 0) el.currentTime = from / 1000;
              if (start) play();
            }}
            onPlay={() => { setPlaying(true); setEnded(false); setPlayError(false); }}
            // A browser sends "pause" just before "ended": reaching the end is not the person pausing.
            onPause={(e) => { if (!e.currentTarget.ended) setPlaying(false); }}
            onEnded={() => { setPlaying(false); setEnded(true); setHolding(chain); }} />
        )}
        {playError && <p class="alert alert-error" role="alert">This browser could not play the recording.</p>}

        <div class="watch-controls">
          <button class="btn btn-primary" disabled={!src} onClick={() => { if (playing) audio.current?.pause(); else play(); }}>
            {playing ? 'Pause' : at === 0 && ms === 0 ? 'Play the interview' : ended ? 'Play it again' : 'Play this answer'}
          </button>
          <label class="watch-scrub">
            <span class="small muted">{(ms / 1000).toFixed(1)} s of {(durationMs / 1000).toFixed(0)} s</span>
            <input type="range" min={0} max={Math.max(0, durationMs)} step={100} value={Math.min(ms, durationMs)}
              onInput={(e) => {
                const to = Number((e.currentTarget as HTMLInputElement).value);
                setMs(to);
                setEnded(false);
                setHolding(false);
                if (audio.current) audio.current.currentTime = to / 1000;
              }} />
          </label>
          <label class="inline-check small muted">
            <input type="checkbox" checked={chain} onChange={(e) => { const on = (e.currentTarget as HTMLInputElement).checked; setChain(on); if (!on) setHolding(false); }} /> Play them all
          </label>
          <button class="btn" disabled={at === 0} onClick={() => go(at - 1, playing)}>Previous</button>
          <button class="btn" disabled={last} onClick={() => go(at + 1, playing || holding)}>Next answer</button>
        </div>

        {over && fb && (
          <div class="watch-feedback" role="status">
            <p class="watch-score">{fb.score != null && <strong>{fb.score} / 5</strong>} {fb.note}</p>
            {fb.good && <p class="small"><strong>What worked.</strong> {fb.good}</p>}
            {fb.improve && <p class="small"><strong>What to change.</strong> {fb.improve}</p>}
            {holding && !last && (
              <p class="small muted">The next answer plays in a moment. <button class="btn-link" onClick={() => setHolding(false)}>Stay here</button></p>
            )}
          </div>
        )}
        {over && !fb && <p class="small muted watch-feedback">No report is ready for this interview yet, so there is no coaching to show here. <Link to={`/interviews/${props.id}`}>Open the report</Link>.</p>}
        {recorded && !src && <p class="small muted" role="status"><Spinner /> Loading the recording…</p>}
      </div>
    </div>
  );
}
