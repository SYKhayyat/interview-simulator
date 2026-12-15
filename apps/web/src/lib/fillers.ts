// The interviewer's short acknowledgements ("Mm-hmm.", "Okay.", …), played from
// files recorded once by `npm run make-fillers`. They are what a person says
// while they take in an answer, and they cover the wait between Done and the
// next question — a request to the voice provider would start after that wait
// instead of during it.
import { FILLER_ALL, type FillerKind } from '@isim/core';

/** Where the recorded clips live (apps/web/public/fillers, served as static files). */
const BASE = '/fillers';
const FADE_MS = 80;

export class Fillers {
  private readonly els = new Map<FillerKind, HTMLAudioElement>();
  private current: HTMLAudioElement | null = null;

  /** Fetches every clip now, so the first acknowledgement is not the one that waits. */
  preload(speech: boolean): void {
    if (!speech) return;
    for (const kind of FILLER_ALL) {
      if (this.els.has(kind)) continue;
      const el = new Audio(`${BASE}/${kind}.mp3`);
      el.preload = 'auto';
      // A missing file must not break the interview: it just means no acknowledgement.
      el.onerror = () => this.els.delete(kind);
      this.els.set(kind, el);
    }
  }

  /** Plays `kind` from the start; false when there is no clip for it. */
  play(kind: FillerKind): boolean {
    const el = this.els.get(kind);
    if (!el) return false;
    this.stop();
    try {
      el.currentTime = 0;
      el.volume = 1;
      void el.play().catch(() => {}); // refused autoplay is silence, not a failure
    } catch {
      return false;
    }
    this.current = el;
    return true;
  }

  /** Fades out and stops: the next question is about to speak. Safe to call always. */
  stop(): void {
    const el = this.current;
    this.current = null;
    if (!el || el.paused) return;
    const from = el.volume;
    const startedAt = performance.now();
    const step = () => {
      const done = (performance.now() - startedAt) / FADE_MS;
      el.volume = from * Math.max(0, 1 - done);
      if (done < 1) requestAnimationFrame(step);
      else { el.pause(); el.volume = 1; }
    };
    requestAnimationFrame(step);
  }
}
