// The live cues a practice answer can show while it is being spoken: how many
// filler words have gone by and how long the answer has run in words. Both come
// from the live transcript the browser already writes, so nothing is measured
// twice or sent anywhere.
import { findFillers } from '@isim/core';

export interface LiveCues {
  /** Filler words heard so far in this answer. */
  fillers: number;
  /** Words heard so far. */
  words: number;
}

/** Null while there is nothing to count yet, so the cue can stay out of the way. */
export function liveCues(transcript: string): LiveCues | null {
  const text = transcript.trim();
  if (!text) return null;
  const words = text.split(/\s+/).filter(Boolean).length;
  return { fillers: findFillers(text).length, words };
}

/**
 * What one cue line says, in plain words. The browser's own preview drops some
 * "um"s and cannot be told not to, so the count is a floor and says so; the
 * report counts from the server's transcript, which keeps them. Empty when
 * there is nothing worth saying.
 */
export function cueText(cues: LiveCues | null, warnAfter: number): string {
  if (!cues) return '';
  const fillers = cues.fillers > 0 ? `at least ${cues.fillers} filler word${cues.fillers === 1 ? '' : 's'}` : '';
  const long = cues.words >= warnAfter ? `${cues.words} words` : '';
  return [fillers, long].filter(Boolean).join(' · ');
}
