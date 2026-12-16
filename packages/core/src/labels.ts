import { formatLabel } from './formats.ts';
import type { AnswerFeedback, InterviewFormat, InterviewMode, QuestionTheme, Turn } from './types.ts';

/** Human labels for turns: "Q2", "Q2 · follow-up 1", "Your questions". Shared by the web report, CLI and MCP server. */
export function turnLabels(turns: Turn[]): Map<string, string> {
  const m = new Map<string, string>();
  let follow = 0;
  for (const t of turns) {
    if (t.kind === 'closing') { m.set(t.id, 'Your questions'); continue; }
    follow = t.kind === 'question' ? 0 : follow + 1;
    m.set(t.id, `Q${t.mainIndex + 1}${t.kind === 'follow_up' ? ` · follow-up ${follow}` : ''}`);
  }
  return m;
}

const THEME_LABEL: Record<QuestionTheme, string> = {
  conflict: 'Conflict', failure: 'Failure', leadership: 'Leadership', teamwork: 'Teamwork', pressure: 'Pressure', achievement: 'Achievement', other: 'Other',
};
export const themeLabel = (t: QuestionTheme) => THEME_LABEL[t];

export const modeLabel = (m: InterviewMode) => (m === 'interview' ? 'Interview mode' : 'Practice mode');

/** What kind of interview it was: its format where that is not the standard one, else its mode. */
export const interviewLabel = (i: { mode: InterviewMode; format?: InterviewFormat }) => (i.format === 'one_way' ? formatLabel(i.format) : modeLabel(i.mode));
export const questionCount = (n: number) => `${n} question${n === 1 ? '' : 's'}`;

export type GradeLevel = 'strong' | 'almost' | 'fair' | 'work';
export interface GradeWords { level: GradeLevel; label: string }

/** A 1–5 score in words: the only place a number turns into praise or blame, so a page never says two things about one score. */
export function gradeWords(score: number): GradeWords {
  if (score >= 4) return { level: 'strong', label: 'Strong' };
  if (score >= 3.5) return { level: 'almost', label: 'Almost there' };
  if (score >= 2.5) return { level: 'fair', label: 'Fair' };
  return { level: 'work', label: 'Needs work' };
}

/** The whole interview's score: the average of its answers, to one decimal. Null when none was scored. */
export function overallScore(answers: Pick<AnswerFeedback, 'score'>[]): number | null {
  const scores = answers.map((a) => a.score).filter((x): x is number => typeof x === 'number');
  return scores.length ? Math.round((scores.reduce((a, b) => a + b, 0) / scores.length) * 10) / 10 : null;
}
