// The one-way, recorded-video style format, as the screen shows it: what to
// expect on the setup screen, and the clock on the live screen. The rules themselves
// are in @isim/core/formats; nothing here decides anything, it only shows them.
import { ONE_WAY, ONE_WAY_NOTICE, ONE_WAY_TIPS, type OneWayClock } from '@isim/core/formats';
import { duration } from '../lib/format.ts';

/** Setup screen: what to expect, shown when one-way is the kind of interview picked. */
export function OneWayNote() {
  return (
    <div class="oneway-note small">
      <p>Some employers send a link instead of booking a call. You open it, questions appear one at a time, and you
        record each answer with nobody on the other end. They watch the recordings later. This is practice for that.</p>
      <p>The question is shown and read out. You get {ONE_WAY.thinkingMs / 1000} seconds to think, then one recording
        of up to {ONE_WAY.answerMs / 60_000} minutes. No follow-ups, no pause, no second try.</p>
      <p class="muted">{ONE_WAY_NOTICE}</p>
      <details>
        <summary>Tips for recording yourself</summary>
        <ul>{ONE_WAY_TIPS.map((t) => <li key={t}>{t}</li>)}</ul>
      </details>
    </div>
  );
}

/**
 * Live screen: the countdown to think, then what is left of the one take.
 * Both come from the clock in the core, so the screen and the rules agree.
 */
export function OneWayPanel(props: { clock: OneWayClock | null }) {
  const clock = props.clock;
  if (!clock) return null;
  if (clock.phase === 'thinking') {
    return (
      <div class="oneway-clock" role="timer" aria-live="off">
        <span class="oneway-count">{Math.ceil(clock.thinkingLeftMs / 1000)}</span>
        <span class="oneway-label">seconds to think. Recording starts by itself when they run out.</span>
      </div>
    );
  }
  const left = Math.ceil(clock.recordingLeftMs / 1000);
  return (
    <div class="oneway-clock oneway-rec" role="timer" aria-live="off">
      <span class={`oneway-count ${left <= 15 ? 'oneway-low' : ''}`}>{duration(clock.recordingLeftMs)}</span>
      <span class="oneway-label">
        left of your one take. Press Done answering when you have finished; it is sent for you at {duration(ONE_WAY.answerMs)}.
      </span>
    </div>
  );
}
