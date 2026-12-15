// The short acknowledgements the interviewer makes while the next question is
// being worked out — "Mm-hmm.", "Okay.", "Right." — the sounds a person makes
// when they are listening and thinking.
//
// They are recorded once (npm run make-fillers) and played from a file, not
// asked from the voice provider when they are needed: a spoken request takes
// as long to start as the question itself, so it would begin after the wait
// instead of covering it. One file per phrase, in the interviewer's own voice.

export type FillerKind = 'mm-hmm' | 'okay' | 'right' | 'sure' | 'yeah' | 'hmm';

/** Said one after another, so two answers in a row are not met with the same word. */
export const FILLER_KINDS = ['mm-hmm', 'okay', 'right', 'sure', 'yeah'] as const;

/** The longer one, for a wait that has already run on. */
export const FILLER_LONG: FillerKind = 'hmm';

/**
 * What each one says, and so the text that is recorded. These are phrases, not
 * single words, on purpose: a bare "Okay." lasts half a second and covers a
 * third of the wait (1.7 s measured), so the silence after it is what the
 * candidate hears. Two words last about a second and sound like a person
 * taking the answer in. Nothing here judges the answer — no "good", no "great".
 */
export const FILLER_TEXT: Record<FillerKind, string> = {
  'mm-hmm': 'Mm-hmm, right.',
  okay: 'Okay, thank you.',
  right: 'Right, okay.',
  sure: 'Sure, mm-hmm.',
  yeah: 'Yeah, got it.',
  hmm: 'Hmm, okay.',
};

/** Every phrase a recording is needed for. */
export const FILLER_ALL: FillerKind[] = [...FILLER_KINDS, FILLER_LONG];

/**
 * The acknowledgement after the answer numbered `answered` (0 for the first
 * answer of the interview), or null for silence: a person does not answer
 * every turn with a sound, and the same beat every time sounds mechanical.
 */
export function fillerFor(answered: number): FillerKind | null {
  if (answered % 4 === 3) return null;
  return FILLER_KINDS[answered % FILLER_KINDS.length]!;
}
