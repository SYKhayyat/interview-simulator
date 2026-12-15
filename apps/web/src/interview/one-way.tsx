// The one-way, recorded-video style format, as the screen shows it: the choice
// on the setup screen, and the clock on the live screen. The rules themselves
// are in @isim/core/formats; nothing here decides anything, it only shows them.
import type { InterviewFormat } from '@isim/core';
import { formatLabel, ONE_WAY, ONE_WAY_NOTICE, ONE_WAY_TIPS, type OneWayClock } from '@isim/core/formats';
import { duration } from '../lib/format.ts';

const FORMATS: { id: InterviewFormat; title: string; tagline: string }[] = [
  { id: 'standard', title: 'Standard', tagline: 'Questions and follow-ups, at your own pace.' },
  { id: 'one_way', title: formatLabel('one_way'), tagline: 'One question, a moment to think, one take.' },
];

/** Setup screen: the format choice, with the checklist for talking to a camera. */
export function FormatChoice(props: { format: InterviewFormat; onChange: (f: InterviewFormat) => void }) {
  return (
    <fieldset class="field">
      <legend class="field-label"><span class="section-n">2</span>Format</legend>
      <div class="choice-row">
        {FORMATS.map((f) => (
          <label key={f.id} class={`choice ${props.format === f.id ? 'choice-on' : ''}`}>
            <input type="radio" name="format" value={f.id} checked={props.format === f.id} onChange={() => props.onChange(f.id)} />
            <span class="choice-icon" aria-hidden="true">{f.id === 'one_way' ? '🎥' : '💬'}</span>
            <span class="choice-title">{f.title}</span>
            <span class="choice-sub">{f.tagline}</span>
          </label>
        ))}
      </div>
      {props.format === 'one_way' && (
        <div class="oneway-note">
          <p class="small"><strong>Know the format before you face it.</strong> The question is shown and read out,
            then you get {duration(ONE_WAY.thinkingMs)} to think before one recorded answer of up to {duration(ONE_WAY.answerMs)}.
            No follow-ups, no pause, no second try.</p>
          <ul class="small">{ONE_WAY_TIPS.map((t) => <li key={t}>{t}</li>)}</ul>
          <p class="muted small">{ONE_WAY_NOTICE}</p>
        </div>
      )}
      {props.format === 'standard' && (
        <p class="muted small">Questions with follow-ups, which is what most live interviews sound like.</p>
      )}
    </fieldset>
  );
}

/**
 * Live screen: the countdown to think, then what is left of the one take.
 * Both come from the clock in the core, so the screen and the rules agree.
 */
export function OneWayPanel(props: { clock: OneWayClock | null; phase: string }) {
  const clock = props.clock;
  if (!clock) return null;
  if (clock.phase === 'thinking' || props.phase === 'thinking') {
    const secs = Math.ceil(clock.thinkingLeftMs / 1000);
    return (
      <div class="oneway-clock" role="status" aria-live="polite">
        <span class="oneway-count">{secs}</span>
        <span class="oneway-label">
          seconds to think. Your answer is not being recorded yet.
          {clock.phase === 'over' && ' Recording starts now.'}
        </span>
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
