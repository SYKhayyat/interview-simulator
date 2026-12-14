// "Pitch and speed": two charts on one timeline, worked out in the browser from
// the saved recording the first time it is opened.
import { useState } from 'preact/hooks';
import type { RefObject } from 'preact';
import { analyzeProsody, formatMs, normalize, type Phrase, pitchWords, type Prosody, trackPitch, type Word } from '@isim/core';
import { Spinner } from '../components.tsx';

const SAMPLE_RATE = 8000;

async function analyze(url: string, words: Word[]): Promise<Prosody | null> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`audio ${res.status}`);
  // Decoding into a context at 8 kHz resamples the recording on the way.
  const audio = await new OfflineAudioContext(1, 1, SAMPLE_RATE).decodeAudioData(await res.arrayBuffer());
  return analyzeProsody(trackPitch(normalize(audio.getChannelData(0)), audio.sampleRate), words);
}

type Load = { kind: 'idle' | 'working' | 'failed' | 'tooShort' } | { kind: 'ready'; data: Prosody };

export function PitchAndSpeed(props: { url: string; words: Word[]; audio: RefObject<HTMLAudioElement | null> }) {
  const [load, setLoad] = useState<Load>({ kind: 'idle' });
  const open = () => {
    if (load.kind !== 'idle' && load.kind !== 'failed') return;
    setLoad({ kind: 'working' });
    analyze(props.url, props.words).then(
      (data) => setLoad(data ? { kind: 'ready', data } : { kind: 'tooShort' }),
      () => setLoad({ kind: 'failed' }),
    );
  };
  return (
    <details class="prosody" onToggle={(e) => { if (e.currentTarget.open) open(); }}>
      <summary>Pitch and speed</summary>
      {load.kind === 'working' && <p class="small muted" role="status"><Spinner /> Listening to your recording…</p>}
      {load.kind === 'failed' && <p class="small error-text">The recording could not be read. Close this and open it to try again.</p>}
      {load.kind === 'tooShort' && <p class="small muted">There is too little speech in this answer to chart.</p>}
      {load.kind === 'ready' && <Charts data={load.data} audio={props.audio} />}
    </details>
  );
}

const W = 600;
const H = 90;
const BRIDGE_MS = 300;
/** The pitch chart shows this many semitones above and below the usual pitch. */
const SPAN = 8;

function Charts(props: { data: Prosody; audio: RefObject<HTMLAudioElement | null> }) {
  const { contour, phrases } = props.data;
  const [at, setAt] = useState<number | null>(null);
  const end = Math.max(contour[contour.length - 1]?.ms ?? 0, phrases[phrases.length - 1]?.endMs ?? 0, 1);
  const x = (ms: number) => (ms / end) * W;
  const pitchY = (st: number) => H / 2 - (Math.max(-SPAN, Math.min(SPAN, st)) / SPAN) * (H / 2 - 3);
  const maxWpm = Math.max(250, ...phrases.map((p) => p.wpm ?? 0));
  const speedY = (wpm: number) => H - 3 - (wpm / maxWpm) * (H - 6);

  let line = '';
  let last = -Infinity;
  for (const c of contour) {
    if (c.semitones === null) continue;
    // Consonants have no pitch; bridge those gaps, but leave pauses open.
    line += `${c.ms - last <= BRIDGE_MS ? 'L' : 'M'}${x(c.ms).toFixed(1)} ${pitchY(c.semitones).toFixed(1)}`;
    last = c.ms;
  }

  const phraseAt = (ms: number) => phrases.find((p) => ms >= p.startMs && ms <= p.endMs);
  const msFrom = (e: MouseEvent & { currentTarget: Element }) => {
    const box = e.currentTarget.getBoundingClientRect();
    return Math.max(0, Math.min(1, (e.clientX - box.left) / box.width)) * end;
  };
  const play = (ms: number) => {
    const a = props.audio.current;
    if (!a) return;
    a.currentTime = ms / 1000;
    void a.play();
  };
  const here = at === null ? undefined : phraseAt(at);
  const plot = {
    viewBox: `0 0 ${W} ${H}`, preserveAspectRatio: 'none', class: 'plot',
    onPointerMove: (e: PointerEvent & { currentTarget: SVGSVGElement }) => setAt(msFrom(e)),
    onPointerLeave: () => setAt(null),
    onClick: (e: MouseEvent & { currentTarget: SVGSVGElement }) => play(msFrom(e)),
  };
  const cursor = at !== null && <line class="plot-cursor" x1={x(at)} x2={x(at)} y1={0} y2={H} />;

  return (
    <div>
      <Highlights data={props.data} play={play} />

      <h4 class="plot-title">Pitch <span class="muted">the line rises when your voice goes higher and falls when it goes lower; a flat line sounds monotone</span></h4>
      <svg {...plot} role="img" aria-label="Your pitch over the course of the answer">
        <line class="plot-grid" x1={0} x2={W} y1={H / 2} y2={H / 2} />
        <path class="plot-line" d={line} />
        {cursor}
      </svg>

      <h4 class="plot-title">Speed <span class="muted">words per minute, phrase by phrase; the dashed line is 160</span></h4>
      <svg {...plot} role="img" aria-label="Your speaking speed over the course of the answer">
        <line class="plot-grid plot-dashed" x1={0} x2={W} y1={speedY(160)} y2={speedY(160)} />
        {phrases.map((p) => p.wpm !== null && <line key={p.startMs} class="plot-speed" x1={x(p.startMs)} x2={x(p.endMs)} y1={speedY(p.wpm)} y2={speedY(p.wpm)} />)}
        {cursor}
      </svg>
      <div class="plot-axis small muted"><span>0:00</span><span>{formatMs(end)}</span></div>

      <p class="plot-readout small" aria-live="off">
        {here
          ? <>“{here.text}” <span class="muted">{describe(here)}</span></>
          : <span class="muted">Point at a chart to see your words. Click to hear that moment.</span>}
      </p>

      <details class="transcript-details">
        <summary>As a table</summary>
        <table class="plot-table small">
          <thead><tr><th>Time</th><th>What you said</th><th>Words/min</th><th>Voice variety</th></tr></thead>
          <tbody>
            {phrases.map((p) => (
              <tr key={p.startMs}>
                <td><button type="button" class="linkish" onClick={() => play(p.startMs)}>{formatMs(p.startMs)}</button></td>
                <td>{p.text}</td>
                <td>{p.wpm ?? '—'}</td>
                <td>{p.pitchRange === null ? '—' : pitchWords(p.pitchRange)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </div>
  );
}

function describe(p: Phrase): string {
  return [p.wpm !== null && `${p.wpm} words/min`, p.pitchRange !== null && `voice: ${pitchWords(p.pitchRange).toLowerCase()}`].filter(Boolean).join(' · ');
}

/** The stretches that differ most from the rest of this answer. */
function Highlights(props: { data: Prosody; play: (ms: number) => void }) {
  const { phrases, wpm, pitchRange } = props.data;
  const paced = phrases.filter((p) => p.wpm !== null);
  const pitched = phrases.filter((p) => p.pitchRange !== null && p.wpm !== null);
  // With only a couple of phrases there is nothing to compare.
  const fastest = paced.length >= 3 ? paced.reduce((a, b) => (b.wpm! > a.wpm! ? b : a)) : undefined;
  const flattest = pitched.length >= 3 ? pitched.reduce((a, b) => (b.pitchRange! < a.pitchRange! ? b : a)) : undefined;
  const item = (label: string, p: Phrase, detail: string) => (
    <li>
      <strong>{label}</strong> at <button type="button" class="linkish" onClick={() => props.play(p.startMs)}>{formatMs(p.startMs)}</button>: “{p.text}” <span class="muted">({detail})</span>
    </li>
  );
  if (!fastest && !flattest) return null;
  return (
    <ul class="plot-highlights small">
      {fastest && wpm !== null && fastest.wpm! > wpm * 1.25 && item('Fastest', fastest, `${fastest.wpm} words/min, your average here is ${wpm}`)}
      {flattest && pitchRange !== null && flattest.pitchRange! < pitchRange * 0.7 && item('Flattest', flattest, 'your voice rose and fell much less here than usual')}
    </ul>
  );
}
