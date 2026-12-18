// The plan of question types, decided by code and not by a model: which kind
// each main question is, which theme it tries, and whether a closing turn
// follows. Pure and deterministic, so it is fully testable.
import {
  QUESTION_THEMES, QUESTION_TYPES, type Interview, type InterviewFormat, type QuestionMix, type QuestionTheme, type QuestionType, type RoleLevel, type Turn,
} from './types.ts';

/** One main question's kind and, for behavioral or situational, its theme. */
export interface PlannedQuestion {
  type: QuestionType;
  theme: QuestionTheme | null;
  /** A skill from the job posting this question aims at; it then takes the place of the theme. */
  competency?: string;
}

/** The whole interview's shape: one entry per main question, and whether it closes. */
export interface QuestionPlan {
  mains: PlannedQuestion[];
  closing: boolean;
}

/** From this many main questions there is room to choose the kinds; below it every question is behavioral. */
export const KINDS_FROM = 3;

/** The kinds picked for the candidate, in either mode: like a real interview, as far as its length has room. */
export const defaultKinds = (questions: number, format?: InterviewFormat): QuestionType[] => fitKinds(kindsIn(format), questions);

/** How many kinds fit besides behavioral: never more kinds than questions, with the closing turn counted as a kind. */
export const roomForKinds = (questions: number): number => Math.max(0, questions - 1);

/** The kinds chosen besides behavioral, which is always in. */
export const extraKinds = (kinds: QuestionType[]): QuestionType[] => QUESTION_TYPES.filter((k) => k !== 'behavioral' && kinds.includes(k));

/** What gives way first when there are more kinds than questions. */
const DROP_FIRST: QuestionType[] = ['situational', 'motivation', 'opener', 'closing'];

/** The chosen kinds in asking order, each once, with behavioral always in and no more kinds than questions. */
export function fitKinds(kinds: QuestionType[], questions: number): QuestionType[] {
  if (questions < KINDS_FROM) return ['behavioral'];
  let extra = extraKinds(kinds);
  for (const k of DROP_FIRST) if (extra.length > roomForKinds(questions)) extra = extra.filter((e) => e !== k);
  return QUESTION_TYPES.filter((k) => k === 'behavioral' || extra.includes(k));
}

/** The kinds a format can ask: nobody is there to answer the candidate's questions in a recorded one-way interview. */
export const kindsIn = (format: InterviewFormat | undefined): QuestionType[] =>
  QUESTION_TYPES.filter((k) => format !== 'one_way' || k !== 'closing');

/** Themes rotate so one interview covers several, and a theme repeats only after all the others. */
const ROTATION = QUESTION_THEMES.filter((t) => t !== 'other');

/**
 * The themes a role level can fairly be asked about. "Leadership" is planned
 * from mid up: an intern or a first-job candidate has rarely led a team, so the
 * plan does not put that question to them. Without a level, every theme is fair.
 */
export function themePool(level?: RoleLevel | null): QuestionTheme[] {
  return level === 'intern' || level === 'entry' ? ROTATION.filter((t) => t !== 'leadership') : ROTATION;
}

/**
 * Where an interview starts in its themes' rotation, from its id: the same for
 * every turn of one interview, different between interviews, so a short practice
 * does not bring the same three themes every time. Where an interview starts
 * within its level's pool (themePool), so a shorter pool still starts anywhere.
 */
export function themeStart(interviewId: string, level?: RoleLevel | null): number {
  let h = 0;
  for (const c of interviewId) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return h % themePool(level).length;
}

/** A turn's type: an older turn, saved before types existed, is behavioral. */
export const turnType = (t: Turn | undefined | null): QuestionType => t?.type ?? 'behavioral';

export const isThemedType = (t: QuestionType | null | undefined): boolean => t === 'behavioral' || t === 'situational';

/** STAR describes a story of something that happened, so it only fits a behavioral question. */
export const isStarType = (t: QuestionType | null | undefined): boolean => (t ?? 'behavioral') === 'behavioral';

/** A turn's theme, when its type has one. */
export const turnTheme = (t: Turn | undefined | null): QuestionTheme | null => (isThemedType(turnType(t)) ? t?.theme ?? null : null);

/**
 * The model tags each question it writes with a theme, but its words are
 * untrusted: a theme outside the list becomes `other` (never a failed turn),
 * and nothing becomes null, so the planned theme is kept.
 */
export function normalizeTheme(v: unknown): QuestionTheme | null {
  if (typeof v !== 'string' || !v.trim()) return null;
  const theme = v.trim().toLowerCase();
  return (QUESTION_THEMES as string[]).includes(theme) ? (theme as QuestionTheme) : 'other';
}

/**
 * The shape of an interview of `questions` main questions, from the kinds
 * chosen (`mix`; null lets the app pick): the opener, then motivation, then
 * stories with a situational question among them, and a closing turn. Every
 * chosen kind is asked at least once. Fewer than 3 questions: behavioral only.
 * `start` is the place in the theme rotation to begin from (see themeStart).
 * `skills`, from a job posting, are each aimed at once, in order, by the stories
 * and situations; one in three of those stays an ordinary question, so the
 * interview does not read like the posting. `level` narrows the themes to those
 * the level can fairly be asked (themePool).
 */
export function planQuestionTypes(questions: number, mix: QuestionMix | null | undefined = null, start = 0, skills: string[] = [], level: RoleLevel | null = null): QuestionPlan {
  const kinds = fitKinds(mix ?? defaultKinds(questions), questions);
  const pool = themePool(level);
  const mains: PlannedQuestion[] = [];
  if (kinds.includes('opener')) mains.push({ type: 'opener', theme: null });
  if (kinds.includes('motivation')) mains.push({ type: 'motivation', theme: null });
  const themed = questions - mains.length;
  // Every third one is situational; with only two left, the last one is.
  const at = Math.min(2, themed - 1);
  const ordinary = (i: number) => i < themed - (themed % 3) && i % 3 === start % 3;
  let next = 0;
  for (let i = 0; i < themed; i++) {
    const situational = kinds.includes('situational') && i % 3 === at;
    const type = situational ? 'situational' : 'behavioral';
    const competency = ordinary(i) ? undefined : skills[next++];
    mains.push(competency ? { type, theme: null, competency } : { type, theme: pool[(start + i) % pool.length] ?? null });
  }
  return { mains, closing: kinds.includes('closing') };
}

/** One interview's plan, from what was stored when it started: its kinds, its format, its level and its own place in the rotation. */
export function planInterview(i: Pick<Interview, 'id' | 'mix' | 'format' | 'competencies' | 'level'>, questions: number): QuestionPlan {
  const offered = kindsIn(i.format);
  const level = i.level ?? null;
  return planQuestionTypes(questions, i.mix?.filter((k) => offered.includes(k)) ?? defaultKinds(questions, i.format), themeStart(i.id, level), i.competencies ?? [], level);
}

/**
 * The type and theme of the turn about to be asked, from the turns so far and
 * what the interviewer decided to ask: a new main question takes the plan's
 * entry, a follow-up stays on its main question's type and theme, and the
 * closing turn is its own.
 */
export function nextTurnPlan(
  interview: Pick<Interview, 'id' | 'questions' | 'mix' | 'format' | 'competencies' | 'level'>,
  turns: Turn[],
  kind: 'question' | 'follow_up' | 'closing',
): PlannedQuestion {
  if (kind === 'closing') return { type: 'closing', theme: null };
  const last = turns[turns.length - 1];
  if (kind === 'follow_up') return { type: turnType(last), theme: turnTheme(last) };
  const { mains } = planInterview(interview, interview.questions);
  return mains[last ? last.mainIndex + 1 : 0] ?? { type: 'behavioral', theme: null };
}
