// What a strong-answer rewrite changed (idea 1). Pure text comparison, no AI call, so the
// report can point at the exact differences a candidate should care about.
export interface RewriteDelta {
  /** The original leaned on "we" and never said "I". */
  switchesToI: boolean;
  weCount: number;
  iCount: number;
  /** The rewrite shows a number the original did not. */
  addsNumber: boolean;
  /** The rewrite marks a missing fact with [brackets]. */
  addsPlaceholder: boolean;
}

const countWe = (t: string) => (t.match(/\b(?:we|our|us|ours)\b/gi) ?? []).length;
const countI = (t: string) => (t.match(/\bI\b/g) ?? []).length;

export function rewriteDelta(transcript: string, sampleText: string): RewriteDelta {
  const weCount = countWe(transcript);
  const iCount = countI(transcript);
  return {
    switchesToI: weCount > 0 && iCount === 0,
    weCount,
    iCount,
    addsNumber: /\d/.test(sampleText) && !/\d/.test(transcript),
    addsPlaceholder: /\[[^\]]+\]/.test(sampleText),
  };
}
