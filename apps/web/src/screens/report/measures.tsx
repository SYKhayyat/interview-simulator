// One answer's measured numbers: the flags, the tiles that show them and the
// filler highlighting in its transcript.
import { THRESHOLDS } from '@isim/core';
import type { Measures } from '@isim/core';
import { Tile } from '../../components.tsx';
import { duration, seconds } from '../../lib/format.ts';

/** One line of advice per flagged measure (idea 10), in the order the flags render. */
const FLAG_TIPS: [keyof Measures['flags'], string][] = [
  ['fillers', 'Pause in silence instead of filling the gap — the pause reads as thinking.'],
  ['tooShort', 'Add one specific example: what happened, what you did, and how it turned out.'],
  ['tooLong', 'Pick the two points that matter most, say them, then stop.'],
  ['slowStart', 'A short pause to think is fine. If it runs long, say “Let me think for a moment”, then begin.'],
  ['rambling', 'Land on one sentence: the result, or your main point.'],
  ['tooFast', 'Slow down to about 140 words a minute, and take a breath between points.'],
  ['tooSlow', 'Pick up the pace a little, to about 140 words a minute, so your energy comes through.'],
  ['longPause', 'Know your story’s next step before you start, or say that you need a moment.'],
  ['repeats', 'Pause, then say the sentence once.'],
];

export function Flags(props: { m: Measures }) {
  const f = props.m.flags;
  const names = [f.fillers && 'fillers', f.tooShort && 'short', f.tooLong && 'long', f.slowStart && 'slow start', f.rambling && 'rambling',
    f.tooFast && 'fast', f.tooSlow && 'slow', f.longPause && 'long pause', f.repeats && 'repeats'].filter(Boolean);
  if (!names.length) return null;
  const tips = FLAG_TIPS.filter(([k]) => f[k]).map(([, tip]) => tip);
  return (
    <div class="flags-block">
      <span class="flags">{names.map((n) => <span key={n} class="chip">⚑ {n}</span>)}</span>
      <ul class="flag-tips small">
        {tips.map((t) => <li key={t}>{t}</li>)}
      </ul>
    </div>
  );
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

export function MeasureTiles(props: { m: Measures; keepsFillers: boolean; onSeek?: (ms: number) => void }) {
  const { m } = props;
  return (
    <div class="tiles">
      <Tile label="Filler words" flagged={m.flags.fillers}
        value={props.keepsFillers ? m.fillerCount : 'n/a'}
        sub={props.keepsFillers
          ? (m.fillerPerMinute != null ? `${m.fillerPerMinute.toFixed(1)} per min${m.fillers.length ? ` · ${topFillers(m)}` : ''}` : '—')
          : 'This transcriber removes fillers'} />
      <Tile label="Answer length" flagged={m.flags.tooShort || m.flags.tooLong}
        value={m.answerLengthMs != null ? duration(m.answerLengthMs) : m.wordCount != null ? `${m.wordCount} words` : '—'}
        sub={m.answerLengthMs == null ? 'Typed answer' : lengthNote(m)} />
      <Tile label="Rambling" flagged={m.rambling.flagged} value={m.rambling.flagged ? 'Yes' : 'No'}
        sub={m.rambling.flagged ? [m.rambling.quote && `“${m.rambling.quote}”`, m.rambling.reason].filter(Boolean).join(' ') : 'Reached a result'} />
      {m.timeToStartMs != null && <Tile label="Time to start" flagged={m.flags.slowStart} value={seconds(m.timeToStartMs)}
        sub={m.flags.slowStart ? 'Over 10 s, a short pause is fine' : 'From the question to your first word'} />}
      {m.wordsPerMinute != null && (
        <Tile label="Pace" flagged={m.flags.tooFast || m.flags.tooSlow} value={`${m.wordsPerMinute} wpm`}
          sub={m.flags.tooFast ? `Very fast, over ${THRESHOLDS.fastWordsPerMinute}` : m.flags.tooSlow ? `Very slow, under ${THRESHOLDS.slowWordsPerMinute}`
            : 'Pace only matters at the extremes'} />
      )}
      {props.onSeek && props.keepsFillers && m.fillers.length > 0 && (
        <div class="filler-hear">
          <span class="small muted">Hear each one</span>
          {m.fillers.filter((f) => f.startMs != null).slice(0, 12).map((f, i) => (
            <button key={`${f.offset}-${i}`} class="btn-link small" onClick={() => props.onSeek!(f.startMs!)}>“{f.phrase}” {Math.round((f.startMs ?? 0) / 100) / 10}s</button>
          ))}
        </div>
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
  return p.after ? `Longest ${Math.round(p.ms / 1000)} s, after “${p.after}”` : `Longest ${Math.round(p.ms / 1000)} s`;
}

function topFillers(m: Measures): string {
  const c = new Map<string, number>();
  for (const f of m.fillers) c.set(f.phrase, (c.get(f.phrase) ?? 0) + 1);
  return [...c].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([p, n]) => `“${p}” ×${n}`).join(', ');
}

/**
 * The transcript with its filler words marked. Given `onSeek`, each mark is a
 * button that jumps the recording to that moment: hearing your own "um" in
 * place lands harder than counting it.
 */
export function highlight(text: string, m: Measures, onSeek?: (ms: number) => void) {
  const hits = [...m.fillers].filter((f) => f.offset >= 0).sort((a, b) => a.offset - b.offset);
  const out: (string | preact.JSX.Element)[] = [];
  let at = 0;
  for (const h of hits) {
    if (h.offset < at) continue;
    const len = text.slice(h.offset).toLowerCase().startsWith(h.phrase) ? h.phrase.length : (text.slice(h.offset).match(/^\S+/)?.[0].length ?? 0);
    const word = text.slice(h.offset, h.offset + len);
    const canSeek = !!onSeek && h.startMs != null;
    out.push(text.slice(at, h.offset), canSeek
      ? <button class="filler-mark" title="Hear it" onClick={() => onSeek!(h.startMs!)}>{word}</button>
      : <mark title="filler">{word}</mark>);
    at = h.offset + len;
  }
  out.push(text.slice(at));
  return out;
}
