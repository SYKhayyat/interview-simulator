// The helps practice mode offers and a real interview does not. Each one can be
// turned off on the setup screen, and the choice is remembered in this browser.
// Interview mode has none of them, so it has nothing to choose.
import type { InterviewMode } from '@isim/core';

export type PracticeAid = 'warmup' | 'question' | 'skip' | 'pause' | 'timer' | 'transcript' | 'nudge';

export const PRACTICE_AIDS: { id: PracticeAid; label: string }[] = [
  { id: 'warmup', label: '30-second warm-up before the first question' },
  { id: 'question', label: 'Show each question in writing' },
  { id: 'skip', label: 'Let me skip the reading aloud' },
  { id: 'pause', label: 'Let me pause my answer' },
  { id: 'timer', label: 'Show a timer' },
  { id: 'transcript', label: 'Show my words as I speak' },
  { id: 'nudge', label: 'Cut in once if my answer runs too long' },
];

const key = (aid: PracticeAid) => `isim.${aid}`;

/** On unless it was turned off in this browser. */
export function aidOn(aid: PracticeAid): boolean {
  try { return localStorage.getItem(key(aid)) !== 'off'; } catch { return true; }
}

export function setAid(aid: PracticeAid, on: boolean): void {
  try { localStorage.setItem(key(aid), on ? 'on' : 'off'); } catch { /* private window: not remembered */ }
}

/** The warm-up belongs to practice: a real interview does not start with one. */
export const offersWarmUp = (mode: InterviewMode, warmupOn: boolean): boolean => mode === 'practice' && warmupOn;

/** Mobile browsers give the microphone to one consumer at a time, so they get no live transcript. */
export const mobile = () => /Android|iPhone|iPad|iPod/i.test(navigator.userAgent) || (navigator.maxTouchPoints > 1 && /Mac/.test(navigator.userAgent));
