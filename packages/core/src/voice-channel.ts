// The interviewer has one voice. Everything it says — a question, an
// acknowledgement, a question read again — goes through this channel, so two
// sounds can never be audible at once: taking the channel stops whatever held
// it before the caller makes a sound.
//
// This is the guarantee, in one place, rather than a stop call at every site
// that plays something. A sound is anything that can stop itself; the caller
// keeps playing, the channel decides who is allowed to be heard.

export interface Sound {
  /** Stop it now. Must be safe to call when it has already finished. */
  stop(): void;
}

let speaking: Sound | null = null;

/** Takes the voice for `sound`, stopping whatever was speaking until now. */
export function claim(sound: Sound): void {
  const previous = speaking;
  speaking = sound;
  if (previous && previous !== sound) previous.stop();
}

/** Hands the voice back, because `sound` finished on its own. */
export function release(sound: Sound): void {
  if (speaking === sound) speaking = null;
}

/** Stops whatever is speaking. Safe when nothing is. */
export function silence(): void {
  const sound = speaking;
  speaking = null;
  sound?.stop();
}

/** The sound holding the voice, if any. */
export function speakingNow(): Sound | null {
  return speaking;
}
