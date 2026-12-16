// Habits across every answer, not nine flags each.
import type { AnswerFeedback } from '@isim/core';
import { aggregate, pitchWords } from '@isim/core';
import { Tile } from '../../components.tsx';
import { duration, seconds } from '../../lib/format.ts';
import { useSession } from '../../session.ts';
import { Signal, StarRow } from './parts.tsx';

/** `own`: the reader is the person who gave the answers, so their warm-up is a fair line to set them beside. */
export function AggregatePanel(props: { answers: AnswerFeedback[]; own: boolean }) {
  const { me } = useSession();
  const a = aggregate(props.answers);
  // The person's own warm-up, when they recorded one: a fairer line to measure a
  // voice against than a stranger's. Never a target to beat.
  const warmup = props.own ? me.account.warmup ?? null : null;
  if (a.answers === 0) return null;
  const flag = (k: string) => (a.flagged[k] ?? 0) > 0;
  return (
    <section class="card aggregate">
      <h2>Across the interview</h2>
      <div class="tiles">
        {me.config.sttKeepsFillers && <Tile label="Filler words" flagged={flag('fillers')} value={a.fillerPerMinute != null ? `${a.fillerPerMinute}/min` : '—'} sub={`${a.fillerCount} in total`} />}
        <Tile label="Typical answer" flagged={flag('tooLong') || flag('tooShort')} value={duration(a.medianAnswerLengthMs)} sub="the right length depends on the question" />
        {a.medianWpm != null && <Tile label="Pace" flagged={flag('tooFast') || flag('tooSlow')} value={`${a.medianWpm} wpm`} sub={a.wpmRange ? `${a.wpmRange[0]}–${a.wpmRange[1]} across answers` : undefined} />}
        {a.medianTimeToStartMs != null && <Tile label="Time to start" flagged={flag('slowStart')} value={seconds(a.medianTimeToStartMs)} sub="before your first word" />}
        <Tile label="Pauses" flagged={flag('longPause')} value={a.pauses} sub={a.longestPauseMs ? `longest ${Math.round(a.longestPauseMs / 1000)} s` : 'none over 2 s'} />
        {a.pitchRangeST != null && (
          <Tile label="Voice variety" flagged={a.pitchRangeST < 2} value={pitchWords(a.pitchRangeST)}
            sub={warmup ? `${a.pitchRangeST} semitones; your warm-up was ${warmup.pitchRangeST}` : 'how much your voice rose and fell'} />
        )}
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
