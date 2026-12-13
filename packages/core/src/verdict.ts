// Verdict band + confidence (idea 4): a stable, data-derived headline next to the prose
// verdict, so the score is defensible and not just the model's mood.
import type { AnswerFeedback } from './types.ts';

const avg = (xs: number[]): number | null => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);

export interface VerdictBand {
  band: { label: string; reason: string };
  confidence: { level: 'low' | 'medium' | 'high'; reason: string };
}

export function verdictBand(answers: AnswerFeedback[]): VerdictBand {
  const scores = answers.map((a) => a.score).filter((x): x is number => typeof x === 'number');
  const mean = avg(scores);
  const resultAvg = avg(answers.map((a) => a.star?.result).filter((x): x is number => typeof x === 'number'));

  let label = 'Needs work';
  let reason = 'Several answers did not land a clear outcome yet.';
  if (mean === null) { label = 'Not scored'; reason = 'This report was produced without an AI score.'; }
  else if (mean >= 4) { label = 'Strong'; reason = 'The answers were specific and reached a clear result.'; }
  else if (mean >= 2.5) { label = 'Promising'; reason = 'Solid answers; a few still need a sharper result.'; }
  if (mean !== null && mean >= 4 && resultAvg !== null && resultAvg < 2) {
    label = 'Promising';
    reason = 'Strong content, but some answers stop before the outcome.';
  }

  const measured = answers.filter((a) => a.measures.answerLengthMs != null).length;
  let level: 'low' | 'medium' | 'high' = 'medium';
  let creason = 'Based on the answers we could measure.';
  if (answers.length <= 1) { level = 'low'; creason = 'Only one answer, so this is a rough read.'; }
  else if (answers.length >= 4 && measured >= Math.ceil(answers.length * 0.8)) {
    level = 'high'; creason = `Based on ${answers.length} measured answers.`;
  }
  return { band: { label, reason }, confidence: { level, reason: creason } };
}
