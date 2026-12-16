// The interview split at the check-in: the habits before the candidate stopped
// to look, and the ones after. The check-in is the divider, so this works even
// when they wrote nothing at it — and it is the one before-and-after the app can
// honestly make, because both halves are measured the same way.
import type { Halftime } from '@isim/core';
import { duration } from '../../lib/format.ts';

type Row = { label: string; before: string | null; after: string | null; verdict: 'better' | 'worse' | 'same' | null };

/** A tenth either way is noise; past that the direction is worth naming. */
const MOVE = 0.1;

/**
 * Whether the second half moved in the direction the measure wants. `lower` is
 * better for fillers and silences; pace and length are judged per question, so
 * no direction is claimed for them.
 */
function verdict(before: number | null, after: number | null, better: 'lower' | null): Row['verdict'] {
  if (before === null || after === null || before === after) return before === null || after === null ? null : 'same';
  if (!better) return null;
  const ratio = (after - before) / Math.max(Math.abs(before), 1);
  if (Math.abs(ratio) < MOVE) return 'same';
  return (better === 'lower') === (ratio < 0) ? 'better' : 'worse';
}

const WORD: Record<Exclude<Row['verdict'], null>, string> = { better: 'better', worse: 'worse', same: 'about the same' };

export function HalfTimeCard(props: { h: Halftime }) {
  const { before, after } = props.h;
  const sec = (ms: number | null) => (ms === null ? null : `${Math.round(ms / 1000)} s`);
  const rows: Row[] = [
    { label: 'Filler words a minute', before: before.fillerPerMinute === null ? null : `${before.fillerPerMinute}`, after: after.fillerPerMinute === null ? null : `${after.fillerPerMinute}`, verdict: verdict(before.fillerPerMinute, after.fillerPerMinute, 'lower') },
    { label: 'Typical answer', before: sec(before.medianAnswerLengthMs), after: sec(after.medianAnswerLengthMs), verdict: verdict(before.medianAnswerLengthMs, after.medianAnswerLengthMs, null) },
    { label: 'Pace', before: before.medianWpm === null ? null : `${before.medianWpm} wpm`, after: after.medianWpm === null ? null : `${after.medianWpm} wpm`, verdict: verdict(before.medianWpm, after.medianWpm, null) },
    { label: 'Silences of 2 s or more', before: String(before.pauses), after: String(after.pauses), verdict: verdict(before.pauses, after.pauses, 'lower') },
    { label: 'Longest silence', before: before.longestPauseMs ? duration(before.longestPauseMs) : null, after: after.longestPauseMs ? duration(after.longestPauseMs) : null, verdict: verdict(before.longestPauseMs, after.longestPauseMs, 'lower') },
  ].filter((r) => r.before !== null && r.after !== null);

  if (rows.length === 0) return null;
  return (
    <section class="card halftime" id="halftime" aria-labelledby="halftime-heading">
      <h2 id="halftime-heading">Half time</h2>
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
      {rows.every((r) => r.verdict === 'worse') && (
        <p class="small muted">The second half slipped on every measure here. That is worth one more run at the same pace, not a change of plan.</p>
      )}
    </section>
  );
}
