// The shape of an interview, as opposed to its mode. The mode says how much
// help the screen gives (practice shows the question and can pause; interview
// is by ear only). The format says what kind of interview the person is
// practising, and the rules below are what make it that kind.
//
// Only one format so far: the one-way, recorded-video style interview, where
// the question is shown and read out, you get a fixed time to think, and then
// one take. No follow-up, no second try.
import type { InterviewFormat } from './types.ts';

export const INTERVIEW_FORMATS: readonly InterviewFormat[] = ['standard', 'one_way'];

/** Everything the one-way format fixes, in one place, so the browser and the rules cannot disagree. */
export const ONE_WAY = {
  /** Thinking time, measured from the end of the question being read out. */
  thinkingMs: 30_000,
  /** One recorded answer. No pause, no second take. */
  answerMs: 2 * 60_000,
  /**
   * 30 s of thinking plus 2 min of answer is 2.5 min a question, so four fit
   * inside the 10-minute hard stop. A longer one-way interview would run into it.
   */
  maxQuestions: 4,
  /** A one-way interview never comes back with a second question. */
  followUps: 0,
} as const;

export type OneWayPhase = 'thinking' | 'recording' | 'over';

export interface OneWayClock {
  phase: OneWayPhase;
  /** Time left to think; 0 once recording has started. */
  thinkingLeftMs: number;
  /** Time left to record; the whole answer time before it starts. */
  recordingLeftMs: number;
}

/**
 * Where a one-way answer is, `nowMs` after thinking began. The anchor is the
 * one thing a reloaded page keeps: it is written down when the question has
 * been read out, so reloading the page moves the clock on rather than
 * starting it again, and no reload can buy extra time.
 */
export function oneWayClock(anchorMs: number, nowMs: number): OneWayClock {
  const elapsed = Math.max(0, nowMs - anchorMs);
  if (elapsed < ONE_WAY.thinkingMs) {
    return { phase: 'thinking', thinkingLeftMs: ONE_WAY.thinkingMs - elapsed, recordingLeftMs: ONE_WAY.answerMs };
  }
  const recorded = elapsed - ONE_WAY.thinkingMs;
  if (recorded < ONE_WAY.answerMs) {
    return { phase: 'recording', thinkingLeftMs: 0, recordingLeftMs: ONE_WAY.answerMs - recorded };
  }
  return { phase: 'over', thinkingLeftMs: 0, recordingLeftMs: 0 };
}

/** How many main questions a format allows, whatever was asked for. */
export function formatQuestions(format: InterviewFormat, wanted: number): number {
  return format === 'one_way' ? Math.min(wanted, ONE_WAY.maxQuestions) : wanted;
}

export const formatLabel = (f: InterviewFormat) => (f === 'one_way' ? 'One-way video style' : 'Standard');

/**
 * What to know before talking to a camera. Shown on the setup screen when the
 * one-way format is chosen: the point of the format is knowing it before you
 * meet it, not being surprised by it in a real interview.
 */
export const ONE_WAY_TIPS: readonly string[] = [
  'Look at the camera, not at the question, while you answer',
  'Say the result out loud: what changed, and by how much',
  'One take. There is no pause and no second try',
  'Nobody is listening live, so the silences are yours: fill them deliberately',
];

/** What the one-way format does not record, said plainly: it is audio only. */
export const ONE_WAY_NOTICE = 'Your answer is recorded as audio only. This is the shape of the interview, not a video call: nothing is filmed and nobody is watching live.';
