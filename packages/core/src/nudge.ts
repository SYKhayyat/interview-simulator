// The off-track nudge (§4.16): when an answer in practice runs well past the
// length its question calls for, the interviewer cuts in once and asks for
// the bottom line. It is the thing a good interviewer does and a recording never
// does, and it costs nothing: the line is recorded once and played from a file.
//
// Two things make it safe to ship rather than annoying:
// - it fires at 1.5 times what the question calls for, so an answer that is
//   merely long is not interrupted;
// - it only fires in practice, and only in a gap between words.
import type { InterviewFormat, InterviewMode, TurnKind } from './types.ts';

/**
 * How long an answer should run, by kind of question, in milliseconds. A
 * follow-up asks for one detail, so it earns less room than a main question.
 * These are ceilings, not targets: the nudge is at 1.5 times.
 */
export const EXPECTED_MAX_MS: Record<TurnKind, number> = { question: 2 * 60_000, follow_up: 90_000 };

/** A nudge lands at 1.5 times the length its question calls for. */
export const NUDGE_AT = 1.5;

/** When, in recorded time, the interviewer may cut in on this answer. */
export const nudgeAtMs = (kind: TurnKind): number => Math.round(EXPECTED_MAX_MS[kind] * NUDGE_AT);

/**
 * What the interviewer says. It has to suit any question and any answer, also one
 * that already told the result, so it does not ask for the result. Recorded once in the interviewer's own voice
 * (`npm run make-fillers`, like the acknowledgements): a request to the voice
 * provider would start seconds after the moment it is meant to land in.
 */
export const NUDGE_TEXT = "Let me stop you there. What's the bottom line?";

/**
 * How long the microphone has to have been quiet before the interviewer may cut
 * in. Anything shorter and the line lands in the middle of a word, which is the
 * one thing that makes an interruption feel like a machine.
 */
export const NUDGE_QUIET_MS = 300;

export interface NudgeInput {
  mode: InterviewMode;
  format: InterviewFormat;
  kind: TurnKind;
  /** Recorded time so far. */
  elapsedMs: number;
  /** How long the microphone has been quiet, in milliseconds. */
  quietMs: number;
  /** The person can turn it off; that is a setting, not a hint. */
  enabled: boolean;
  /** Whether this answer has already been interrupted: at most one per answer. */
  alreadyNudged: boolean;
}

/** Whether the interviewer may cut in now. */
export function mayNudge(i: NudgeInput): boolean {
  if (!i.enabled || i.alreadyNudged) return false;
  // Practice only. An interview is meant to be the real thing, where nobody
  // stops you; a one-way take is never interrupted either, and its recording is
  // shorter than the nudge point anyway.
  if (i.mode !== 'practice' || i.format !== 'standard') return false;
  return i.elapsedMs >= nudgeAtMs(i.kind) && i.quietMs >= NUDGE_QUIET_MS;
}
