// The interview split at the check-in: what the measures said before the
// candidate stopped to look, and what they say after. This is the one comparison
// the app can make that no other tool can — the stop itself is the divider, so
// it works whether or not they said what they meant to change.
import { aggregate } from './aggregate.ts';
import type { AnswerFeedback, Halftime, TraceEvent } from './types.ts';

/**
 * The two halves, or null when the split leaves one side empty: a check-in
 * before the first answer or after the last says nothing about progress.
 */
export function halftimeOf(answers: AnswerFeedback[], splitAt: number, note: string | null = null): Halftime | null {
  if (!Number.isInteger(splitAt) || splitAt <= 0 || splitAt >= answers.length) return null;
  return {
    splitAt,
    before: aggregate(answers.slice(0, splitAt)),
    after: aggregate(answers.slice(splitAt)),
    note: note?.trim() ? note.trim() : null,
  };
}

/**
 * Where the first check-in was, from the interview's own timeline: how many
 * answers were in when it opened, and the note written with it (if any). The
 * client records both as events, so nothing new has to be stored or migrated.
 */
export function checkInMark(events: TraceEvent[]): { splitAt: number; note: string | null } | null {
  const opened = events.filter((e) => e.type === 'checkpoint_opened').sort((a, b) => a.at.localeCompare(b.at))[0];
  if (!opened) return null;
  const splitAt = Math.round(Number(opened.data?.answered));
  if (!Number.isFinite(splitAt) || splitAt <= 0) return null;
  const noted = events
    .filter((e) => e.type === 'checkpoint_note' && e.at >= opened.at)
    .map((e) => e.data?.text)
    .find((t): t is string => typeof t === 'string' && t.trim().length > 0);
  return { splitAt, note: noted ? noted.trim().slice(0, 240) : null };
}
