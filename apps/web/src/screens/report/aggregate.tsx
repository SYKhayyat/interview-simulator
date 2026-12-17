// Habits across every answer, not nine flags each.
import type { AnswerFeedback } from '@isim/core';
import { aggregate, flagCount, pitchWords } from '@isim/core';
import { Tile } from '../../components.tsx';
import { duration, seconds } from '../../lib/format.ts';
import { useSession } from '../../session.ts';
import { Signal, StarRow } from './parts.tsx';

/** The filler tile's sub-line: which words were said, not just how many (idea 14). */
function fillerSub(a: ReturnType<typeof aggregate>): string {
  const which = a.fillerCounts.map(([p, n]) => `“${p}” ×${n}`).join(', ');
  const total = `${a.fillerCount} in total`;
  return which ? `${total} · ${which}` : total;
}

/** The most common flag across the interview, as [key, count] (idea 11). */
function topFlag(a: ReturnType<typeof aggregate>): [string, number] | null {
  const top = Object.entries(a.flagged).filter(([, n]) => n > 0).sort((x, y) => y[1] - x[1])[0];
  return top ?? null;
}

export function AggregatePanel(props: { answers: AnswerFeedback[] }) {
  const { me } = useSession();
  const a = aggregate(props.answers);
  if (a.answers === 0) return null;
  const flag = (k: string) => (a.flagged[k] ?? 0) > 0;
  const clean = props.answers.filter((x) => flagCount(x.measures) === 0).length;
  const top = topFlag(a);
  return (
    <section class="card aggregate">
      <h2>Across the interview</h2>
      {/* The one-line summary (idea 11): the state of the whole interview in one sentence. */}
      <p class="summary-line">
        {clean} of {a.answers} answer{a.answers === 1 ? '' : 's'} had no flags
        {top !== null ? `, and ${top[1]} answer${top[1] === 1 ? ' was' : 's were'} flagged for ${top[0] === 'fillers' ? 'filler words' : top[0] === 'tooShort' ? 'being short' : top[0] === 'tooLong' ? 'running long' : top[0] === 'slowStart' ? 'a slow start' : top[0] === 'tooFast' ? 'fast pace' : top[0] === 'tooSlow' ? 'slow pace' : top[0] === 'longPause' ? 'a long pause' : top[0] === 'repeats' ? 'repeated words' : 'rambling'}.` : '.'}
      </p>
      <div class="tiles">
        {me.config.sttKeepsFillers && <Tile label="Filler words" flagged={flag('fillers')} value={a.fillerPerMinute != null ? `${a.fillerPerMinute}/min` : '—'} sub={fillerSub(a)} />}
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
