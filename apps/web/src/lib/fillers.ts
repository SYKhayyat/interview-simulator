// The interviewer's short acknowledgements ("Mm-hmm, right.", "Hmm, okay."), played from
// files recorded once by `npm run make-fillers`. They are what a person says
// while they take an answer in, and they cover the wait between Done and the
// next question — a request to the voice provider would start after that wait
// instead of during it.
//
// A clip takes the interviewer's voice channel (@isim/core), exactly as a
// spoken question does, so the two can never be audible together: whichever
// starts second stops the first.
import { claim, release, type FillerKind, type Sound, FILLER_KINDS } from '@isim/core';

/** Where the recorded clips live (apps/web/public/fillers, served as static files). */
const BASE = '/fillers';

export class Fillers {
  private readonly els = new Map<FillerKind, HTMLAudioElement>();
  /** The clip holding the voice, if one is. */
  private token: Sound | null = null;
  private audio: HTMLAudioElement | null = null;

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

  /** Plays `kind` from the start; false when there is no clip for it. */
  play(kind: FillerKind): boolean {
    const el = this.els.get(kind);
    if (!el) return false;
    const token: Sound = { stop: () => { this.hush(el); release(token); } };
    // Takes the voice: if the question were speaking, it stops here, and the
    // question does the same to this clip when it starts.
    this.token = token;
    this.audio = el;
    claim(token);
    try {
      el.currentTime = 0;
      el.volume = 1;
      void el.play().catch(() => {}); // refused autoplay is silence, not a failure
    } catch {
      return false;
    }
    return true;
  }

  /** Stops the clip now, with no fade: a fade is two voices over each other for as long as it lasts. */
  stop(): void {
    const token = this.token;
    this.token = null;
    token?.stop();
  }

  /** Whether a clip is audible right now. */
  get playing(): boolean {
    return this.audio !== null && !this.audio.paused;
  }

  private hush(el: HTMLAudioElement): void {
    try {
      el.pause();
      el.currentTime = 0;
      el.volume = 1;
    } catch { /* the element is gone; it cannot be heard either */ }
    if (this.audio === el) this.audio = null;
  }
}
