// The interviewer's short acknowledgements ("Mm-hmm, right.", "Hmm, okay."), played from
// files recorded once by `npm run make-fillers`. They break a long wait for the
// next question, which then follows the clip directly: it is
// fetched while the clip plays, and `over` says when the clip is done.
//
// A clip takes the interviewer's voice channel (@isim/core), exactly as a
// spoken question does, so the two can never be audible together: whichever
// starts second stops the first.
import { claim, release, type FillerKind, type Sound, FILLER_KINDS } from '@isim/core';

/** Where the recorded clips live (apps/web/public/fillers, served as static files). */
const BASE = '/fillers';
/** Longer than any clip (they are about a second). */
const CLIP_LIMIT_MS = 3000;

export class Fillers {
  private readonly els = new Map<FillerKind, HTMLAudioElement>();
  /** The clip holding the voice, if one is. */
  private token: Sound | null = null;

  /** Fetches every clip now, so the first acknowledgement is not the one that waits. */
  preload(speech: boolean): void {
    if (!speech) return;
    for (const kind of FILLER_KINDS) {
      if (this.els.has(kind)) continue;
      const el = new Audio(`${BASE}/${kind}.mp3`);
      el.preload = 'auto';
      // A missing file must not break the interview: it just means no acknowledgement.
      el.onerror = () => this.els.delete(kind);
      this.els.set(kind, el);
    }
  }

  /** Settles when the clip being said is over, however it ends; null when none is. */
  over: Promise<void> | null = null;

  /** Plays `kind` from the start; false when there is no clip for it. */
  play(kind: FillerKind): boolean {
    const el = this.els.get(kind);
    if (!el) return false;
    let settle = () => {};
    const over = new Promise<void>((r) => { settle = r; });
    const end = () => {
      clearTimeout(timer);
      release(token);
      if (this.over === over) { this.over = null; this.token = null; }
      settle();
    };
    const token: Sound = { stop: () => { silenceClip(el); end(); } };
    // The question waits for the clip, so a clip that never says it ended must not hold it.
    const timer = setTimeout(() => token.stop(), CLIP_LIMIT_MS);
    // Takes the voice: whatever was speaking stops here.
    claim(token);
    this.token = token;
    this.over = over;
    el.onended = end;
    try {
      el.currentTime = 0;
      el.play().catch(end); // refused autoplay is silence, not a failure
    } catch {
      end();
      return false;
    }
    return true;
  }

  /** Stops the clip now, with no fade: a fade is two voices over each other for as long as it lasts. */
  stop(): void {
    this.token?.stop();
  }
}

function silenceClip(el: HTMLAudioElement): void {
  try {
    el.pause();
    el.currentTime = 0;
  } catch { /* the element is gone; it cannot be heard either */ }
}
