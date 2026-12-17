// The answer's recording and transcript in the open (idea 12), with a timeline
// strip to scale (idea 13). One answer playing pauses any other: an interview's
// recordings all live on this page, and two voices at once is a bug, not a mix.
import { useEffect, useMemo, useState } from 'preact/hooks';
import { markedTokens, wordAtMs, SILENCE_MS } from '../../lib/marked-transcript.ts';
import type { MarkedToken } from '../../lib/marked-transcript.ts';
import type { Measures, Word } from '@isim/core';
import { Spinner } from '../../components.tsx';
import { playable } from '../../lib/media.ts';

/** The one recording allowed to be sounding right now. */
let activeAudio: HTMLAudioElement | null = null;

function hushOthers(el: HTMLAudioElement): void {
  if (activeAudio && activeAudio !== el) activeAudio.pause();
  activeAudio = el;
}

/**
 * The recording, fetched and converted once a card is opened: as it was
 * recorded it has no length and cannot be moved through.
 */
export function Player(props: { url: string; audio: { current: HTMLAudioElement | null }; onPlay?: () => void; onPause?: () => void }) {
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
  return (
    <audio
      ref={(el) => { props.audio.current = el; }}
      controls
      src={src}
      class="audio"
      onPlay={() => { if (props.audio.current) hushOthers(props.audio.current); props.onPlay?.(); }}
      onPause={() => props.onPause?.()}
    />
  );
}

const secs = (ms: number) => (ms / 1000).toFixed(1).replace(/\.0$/, '');

/** One word of the transcript, clickable to play from there. Not a Tab stop: the player is the keyboard way in. */
function Word(props: { t: MarkedToken; onSeek: (ms: number) => void; lit: boolean }) {
  const { t } = props;
  const cls = [t.filler && 'mt-filler', t.quote && 'mt-quote', t.ramble && 'mt-ramble', props.lit && 'mt-lit'].filter(Boolean).join(' ');
  return (
    <button class={`mt-word ${cls}`} tabIndex={-1} title={t.startMs != null ? `Play from ${secs(t.startMs)} s` : undefined}
      onClick={() => t.startMs != null && props.onSeek(t.startMs)}>
      {t.text}
    </button>
  );
}

/**
 * The open transcript: the words as they were said, with the filler words
 * marked, the long silences written in place, the report's quotes underlined
 * and the rambling stretch dashed. As it plays, the current word lights up.
 */
export function TranscriptPlayer(props: {
  transcript: string;
  url: string | null;
  words: Word[];
  m?: Measures;
  quotes?: string[];
  /** Shared with the card, so the pitch charts and this follow one playhead. */
  audio: { current: HTMLAudioElement | null };
}) {
  const { transcript, url, words, m } = props;
  // Marking the transcript is text work for every render it feeds; the playhead
  // ticks 8 times a second, so this is memoized and never recomputed for it.
  const tokens = useMemo(() => markedTokens(transcript, words, m, props.quotes), [transcript, words, m, props.quotes]);
  const [ms, setMs] = useState(0);
  const [playing, setPlaying] = useState(false);
  const durationMs = words.length ? Math.ceil(words[words.length - 1]!.endMs) : 0;

  // The one timer that moves the light and the playhead, and notices when the
  // element was paused from elsewhere (another card took its turn).
  useEffect(() => {
    if (!playing) return;
    const id = setInterval(() => {
      const el = props.audio.current;
      if (!el) return;
      setMs(el.currentTime * 1000);
      if (el.paused) setPlaying(false);
    }, 120);
    return () => clearInterval(id);
  }, [playing, props.audio]);

  const seek = (at: number) => {
    const el = props.audio.current;
    if (!el) return;
    hushOthers(el);
    el.currentTime = Math.max(0, at / 1000);
    setMs(el.currentTime * 1000);
    void el.play().catch(() => { /* a browser that refuses still moved the playhead */ });
  };
  const lit = wordAtMs(tokens, ms);
  const hasTimings = words.length > 0;

  return (
    <div class="transcript-player">
      <h3 class="mt-head">Your answer, marked up</h3>
      <div class="tp-controls">
        {/* The browser's own player: it plays, pauses and scrubs; this follows it. */}
        {url && <Player url={url} audio={props.audio}
          onPlay={() => setPlaying(true)}
          onPause={() => { setPlaying(false); if (props.audio.current) setMs(props.audio.current.currentTime * 1000); }} />}
        {hasTimings && <TimelineStrip tokens={tokens} durationMs={durationMs} ms={ms} onSeek={seek} />}
      </div>
      <p class="transcript mt-transcript" aria-label="Your answer, marked up">
        {tokens.map((t, i) => (
          <span key={i}>
            {t.word
              ? <Word t={t} lit={lit === t && playing} onSeek={seek} />
              : t.text}
            {t.silenceAfterMs != null && (
              <button class="mt-silence" tabIndex={-1} title="Play from the end of this silence"
                onClick={() => seek((t.endMs ?? 0) + t.silenceAfterMs!)}>
                [{secs(t.silenceAfterMs)} sec pause]
              </button>
            )}
          </span>
        ))}
      </p>
      <p class="small muted mt-legend">
        Filler words are <mark class="mt-filler">marked</mark>.
        {url && ' Click any word to play from there.'}
        {' '}Pauses of {SILENCE_MS / 1000} seconds or more are written in place.
        {m?.rambling.quote && ' The dashed part is the stretch that circled without landing.'}
      </p>
    </div>
  );
}

/** One stretch of the answer, on the recording's own clock. */
type Seg = { kind: 'speech' | 'silence' | 'filler'; from: number; to: number };

function segments(tokens: MarkedToken[], durationMs: number): Seg[] {
  const timed = tokens.filter((t) => t.word && t.startMs != null);
  const segs: Seg[] = [];
  let last: MarkedToken | null = null;
  for (const t of timed) {
    if (last && t.startMs! - last.endMs! >= SILENCE_MS) {
      segs.push({ kind: 'speech', from: last.startMs!, to: last.endMs! });
      segs.push({ kind: 'silence', from: last.endMs!, to: t.startMs! });
    } else if (last) {
      segs.push({ kind: 'speech', from: last.startMs!, to: Math.max(last.endMs!, last.startMs!) });
    }
    if (t.filler) segs.push({ kind: 'filler', from: t.startMs!, to: Math.max(t.endMs ?? 0, t.startMs! + 60) });
    last = t;
  }
  if (last) segs.push({ kind: 'speech', from: last.startMs!, to: Math.max(last.endMs!, last.startMs!) });
  // The recording may run past the last timed word: the tail is silence, not nothing.
  const end = last?.endMs ?? 0;
  if (durationMs - end >= SILENCE_MS) segs.push({ kind: 'silence', from: end, to: durationMs });
  return segs;
}

/**
 * The answer's whole length as one thin bar (idea 13): speech, "um"s, long
 * silences and the rambling stretch in different colours, with a playhead.
 * Clicking it jumps there; arrow keys move in 5-second steps.
 */
function TimelineStrip(props: { tokens: MarkedToken[]; durationMs: number; ms: number; onSeek: (ms: number) => void }) {
  const { tokens, durationMs, ms } = props;
  const segs = useMemo(() => (durationMs <= 0 ? [] : segments(tokens, durationMs)), [tokens, durationMs]);
  const rambles = useMemo(() => tokens.filter((t) => t.ramble && t.startMs != null), [tokens]);
  if (durationMs <= 0) return null;
  const r0 = rambles[0];
  const r1 = rambles[rambles.length - 1];
  const pct = (v: number) => `${Math.max(0, Math.min(100, (v / durationMs) * 100))}%`;
  return (
    <div class="tstrip" role="slider" aria-label="Where you are in the recording" aria-valuemin={0} aria-valuemax={Math.round(durationMs / 1000)}
      aria-valuenow={Math.round(ms / 1000)} tabIndex={0}
      onKeyDown={(e) => {
        const step = e.key === 'ArrowRight' ? 5000 : e.key === 'ArrowLeft' ? -5000 : 0;
        if (step) { e.preventDefault(); props.onSeek(ms + step); }
      }}
      onClick={(e) => {
        const box = (e.currentTarget as HTMLElement).getBoundingClientRect();
        props.onSeek(((e.clientX - box.left) / box.width) * durationMs);
      }}
    >
      {segs.map((s, i) => <span key={i} class={`ts-${s.kind}`} style={{ left: pct(s.from), width: pct(s.to - s.from) }} />)}
      {r0 && r1 && <span class="ts-ramble" style={{ left: pct(r0.startMs!), width: pct((r1.endMs ?? 0) - r0.startMs!) }} />}
      <span class="ts-playhead" style={{ left: pct(ms) }} />
    </div>
  );
}
