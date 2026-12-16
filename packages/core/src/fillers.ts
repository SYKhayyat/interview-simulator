// The short acknowledgements the interviewer makes when the next question takes
// unusually long to work out — "Mm-hmm", "Hmm" — the sounds a person makes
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
 * second and sounds cut off. Changing the wording
 * here means recording it again (npm run make-fillers).
 */
export const FILLER_TEXT: Record<FillerKind, string> = {
  'mm-hmm': 'Mm-hmm, right.',
  hmm: 'Hmm, okay.',
};

/** The sound for a long wait after the answer numbered `answered` (from 0): each in turn. */
export function fillerFor(answered: number): FillerKind {
  return FILLER_KINDS[answered % FILLER_KINDS.length]!;
}
