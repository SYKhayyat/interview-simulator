// Verdict band + confidence (idea 4): a stable, data-derived headline next to the prose
// verdict, so the score is defensible and not just the model's mood.
import { gradeWords, overallScore } from './labels.ts';
import type { AnswerFeedback } from './types.ts';

const avg = (xs: number[]): number | null => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);

export interface VerdictBand {
  band: { label: string; reason: string };
  confidence: { level: 'low' | 'medium' | 'high'; reason: string };
}

export function verdictBand(answers: AnswerFeedback[]): VerdictBand {
  const score = overallScore(answers);
  const resultAvg = avg(answers.map((a) => a.star?.result).filter((x): x is number => typeof x === 'number'));

  // The word always comes from the score shown beside it; the reason says what the number leaves out.
  const grade = score === null ? null : gradeWords(score);
  const label = grade?.label ?? 'Not scored';
  const reason = !grade ? 'This report was produced without an AI score.'
    : grade.level === 'strong'
      ? (resultAvg !== null && resultAvg < 2 ? 'Strong content, but some answers stop before the outcome.' : 'The answers were clear and specific.')
    : grade.level === 'almost' ? 'Solid answers; a few still need a sharper finish.'
    : grade.level === 'fair' ? 'Some of this worked, but the answers still miss something important.'
    : 'Several answers did not give the interviewer enough to go on yet.';

  const measured = answers.filter((a) => a.measures.answerLengthMs != null).length;
  let level: 'low' | 'medium' | 'high' = 'medium';
  let creason = 'Based on the answers we could measure.';
  if (answers.length <= 1) { level = 'low'; creason = 'Only one answer, so this is a rough read.'; }
  else if (answers.length >= 4 && measured >= Math.ceil(answers.length * 0.8)) {
    level = 'high'; creason = `Based on ${answers.length} measured answers.`;
  }
  return { band: { label, reason }, confidence: { level, reason: creason } };
}
