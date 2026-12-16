// The interview split at the check-in: the habits before the candidate stopped
// to look, and the ones after. The check-in is the divider, so this works even
// when they wrote nothing at it — and it is the one before-and-after the app can
// honestly make, because both halves are measured the same way.
import type { Halftime } from '@isim/core';
import { GOALS, HALFTIME_MOVE, pausesPerAnswer, type GoalResult } from '@isim/core';
import { duration, seconds } from '../../lib/format.ts';

type Row = { label: string; before: string | null; after: string | null; verdict: 'better' | 'worse' | 'same' | null };

/**
 * Whether the second half moved in the direction the measure wants. `lower` is
 * better for fillers and silences; pace and length are judged per question, so
 * no direction is claimed for them. Nor for the longest silence: more answers
 * give it more chances, so the longer half would look worse for being longer.
 */
function verdict(before: number | null, after: number | null, better: 'lower' | null): Row['verdict'] {
  if (before === null || after === null || before === after) return before === null || after === null ? null : 'same';
  if (!better) return null;
  const ratio = (after - before) / Math.max(Math.abs(before), 1);
  if (Math.abs(ratio) < HALFTIME_MOVE) return 'same';
  return (better === 'lower') === (ratio < 0) ? 'better' : 'worse';
}

const WORD: Record<Exclude<Row['verdict'], null>, string> = { better: 'better', worse: 'worse', same: 'about the same' };

const shown: Record<GoalResult['id'], (v: number) => string> = {
  fillers: (v) => `${v} a minute`,
  shorter: (v) => `${duration(v)} for a typical answer`,
  silences: (v) => `${v} an answer`,
  start: (v) => `${seconds(v)} before your first word`,
};

/** The goal picked at the check-in comes first: it is what they asked to be told. */
function GoalLine(props: { goal: GoalResult }) {
  const { id, before, after, met } = props.goal;
  const label = GOALS.find((g) => g.id === id)?.label;
  if (!label) return null;
  return (
    <p class="halftime-goal">
      Your goal was <strong>{label.toLowerCase()}</strong>.{' '}
      {met === null || before === null || after === null
        ? 'It could not be measured on both sides of the check-in.'
        : <><strong class={met ? 'halftime-better' : undefined}>{met ? 'You did it' : 'Not yet'}</strong>: {shown[id](before)} before, {shown[id](after)} after.</>}
    </p>
  );
}

export function HalfTimeCard(props: { h: Halftime; keepsFillers: boolean }) {
  const { before, after } = props.h;
  const sec = (ms: number | null) => (ms === null ? null : `${Math.round(ms / 1000)} s`);
  const rows = ([
    // A transcriber that drops "um" leaves nothing to compare.
    { label: 'Filler words a minute', hide: !props.keepsFillers, before: before.fillerPerMinute === null ? null : `${before.fillerPerMinute}`, after: after.fillerPerMinute === null ? null : `${after.fillerPerMinute}`, verdict: verdict(before.fillerPerMinute, after.fillerPerMinute, 'lower') },
    { label: 'Typical answer', before: sec(before.medianAnswerLengthMs), after: sec(after.medianAnswerLengthMs), verdict: verdict(before.medianAnswerLengthMs, after.medianAnswerLengthMs, null) },
    { label: 'Pace', before: before.medianWpm === null ? null : `${before.medianWpm} wpm`, after: after.medianWpm === null ? null : `${after.medianWpm} wpm`, verdict: verdict(before.medianWpm, after.medianWpm, null) },
    { label: 'Silences of 2 s or more, per answer', before: `${pausesPerAnswer(before)}`, after: `${pausesPerAnswer(after)}`, verdict: verdict(pausesPerAnswer(before), pausesPerAnswer(after), 'lower') },
    { label: 'Longest silence', before: before.longestPauseMs ? duration(before.longestPauseMs) : null, after: after.longestPauseMs ? duration(after.longestPauseMs) : null, verdict: verdict(before.longestPauseMs, after.longestPauseMs, null) },
  ] as (Row & { hide?: boolean })[]).filter((r) => !r.hide && r.before !== null && r.after !== null);

  const judged = rows.filter((r) => r.verdict !== null);
  const goal = props.h.goal && (props.keepsFillers || props.h.goal.id !== 'fillers') ? props.h.goal : null;

  if (rows.length === 0) return null;
  return (
    <section class="card halftime" id="halftime" aria-labelledby="halftime-heading">
      <h2 id="halftime-heading">Half time</h2>
      {goal && <GoalLine goal={goal} />}
      <p class="small muted">
        You stopped to look after {props.h.splitAt} answer{props.h.splitAt === 1 ? '' : 's'}. Same measures either side of it.
      </p>
      {props.h.note && (
        <p class="halftime-note">At the check-in you wrote: <q>{props.h.note}</q></p>
      )}
      <table class="halftime-table">
        <thead>
          <tr><th scope="col">Measure</th><th scope="col">Before</th><th scope="col">After</th><th scope="col">Then</th></tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.label}>
              <th scope="row">{r.label}</th>
              <td>{r.before}</td>
              <td>{r.after}</td>
              <td class={r.verdict ? `halftime-${r.verdict}` : undefined}>{r.verdict ? WORD[r.verdict] : '—'}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {judged.length > 1 && judged.every((r) => r.verdict === 'worse') && (
        <p class="small muted">The second half slipped on every measure we can judge. That is worth one more run at the same pace, not a change of plan.</p>
      )}
    </section>
  );
}
