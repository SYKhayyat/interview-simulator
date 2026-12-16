// The helps practice mode offers and a real interview does not. Each one can be
// turned off on the setup screen, and the choice is remembered in this browser.
// Interview mode has none of them, so it has nothing to choose.
import type { InterviewMode } from '@isim/core';

export type PracticeAid = 'warmup' | 'question' | 'skip' | 'pause' | 'timer' | 'transcript' | 'cues' | 'hints';

export const PRACTICE_AIDS: { id: PracticeAid; label: string }[] = [
  { id: 'warmup', label: '30-second warm-up before the first question' },
  { id: 'question', label: 'Show each question in writing' },
  { id: 'skip', label: 'Let me skip the reading aloud' },
  { id: 'pause', label: 'Let me pause my answer' },
  { id: 'timer', label: 'Show a timer' },
  { id: 'transcript', label: 'Show my words as I speak' },
  // Off unless it is asked for: counting your own "um"s while you talk is a help to some and a distraction to others.
  { id: 'cues', label: 'Show a running count of filler words and length' },
  { id: 'hints', label: 'A coaching line between answers' },
];

/** Off until it is switched on: a live cue is one more thing to think about while speaking. */
export const AID_OFF_BY_DEFAULT: readonly PracticeAid[] = ['cues'];

const key = (aid: PracticeAid) => `isim.${aid}`;
const offByDefault = (aid: PracticeAid): boolean => AID_OFF_BY_DEFAULT.includes(aid);

/** On unless it was turned off in this browser, and off for the ones that start off. */
export function aidOn(aid: PracticeAid): boolean {
  try {
    const stored = localStorage.getItem(key(aid));
    if (stored !== null) return stored === 'on';
  } catch { /* a private window forgets, so the default stands */ }
  return !offByDefault(aid);
}

export function setAid(aid: PracticeAid, on: boolean): void {
  try { localStorage.setItem(key(aid), on ? 'on' : 'off'); } catch { /* private window: not remembered */ }
}

/** The warm-up belongs to practice: a real interview does not start with one. */
export const offersWarmUp = (mode: InterviewMode, warmupOn: boolean): boolean => mode === 'practice' && warmupOn;

/** Mobile browsers give the microphone to one consumer at a time, so they get no live transcript. */
export const mobile = () => /Android|iPhone|iPad|iPod/i.test(navigator.userAgent) || (navigator.maxTouchPoints > 1 && /Mac/.test(navigator.userAgent));
