// The short acknowledgements the interviewer makes while the next question is
// being worked out — "Mm-hmm", "Hmm" — the sounds a person makes
// when they are listening and thinking.
//
// They are recorded once (npm run make-fillers) and played from a file, not
// asked from the voice provider when they are needed: a spoken request takes
// as long to start as the question itself, so it would begin after the wait
// instead of covering it. One file per phrase, in the interviewer's own voice.

export type FillerKind = 'mm-hmm' | 'hmm';

/**
 * Said in turn, so two answers in a row are not met with the same sound.
 * Only neutral ones belong here: a clip plays before anything has read the
 * answer, so "Okay, thank you." or "Yeah, got it." could follow a death.
 */
export const FILLER_KINDS: readonly FillerKind[] = ['mm-hmm', 'hmm'];

/**
 * What each recording says. Two words on purpose: a single one lasts half a
 * second and covers a third of the wait (1.7 s measured). Changing the wording
 * here means recording it again (npm run make-fillers).
 */
export const FILLER_TEXT: Record<FillerKind, string> = {
  'mm-hmm': 'Mm-hmm, right.',
  hmm: 'Hmm, okay.',
};

/**
 * The acknowledgement after the answer numbered `answered` (0 for the first
 * answer of the interview), or null for silence: a person does not answer
 * every turn with a sound, and the same beat every time sounds mechanical.
 */
export function fillerFor(answered: number): FillerKind | null {
  if (answered % 4 === 3) return null;
  // Counts only the answers that got a sound, so the turns stay alternate across a silent one.
  const spoken = answered - Math.floor(answered / 4);
  return FILLER_KINDS[spoken % FILLER_KINDS.length]!;
}

/** The one for a wait that has run on: never the sound already made for this answer. */
export function fillerForLongWait(first: FillerKind | null): FillerKind {
  return first === 'hmm' ? 'mm-hmm' : 'hmm';
}
