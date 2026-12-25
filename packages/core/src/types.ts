// Domain model. Plain data only: no I/O, no framework. Everything that is
// saved is one of these shapes, so a saved interview is a complete trace.

export type Role = 'user' | 'team' | 'instructor';

export interface Account {
  id: string;
  email: string;
  name: string;
  role: Role;
  /** Stable id from the identity provider (Google `sub`), or a dev/agent id. */
  subject: string;
  createdAt: string;
  noticeAcceptedAt: string | null;
  /** Dev mode settings of the current session; never stored on the account. */
  dev?: DevSettings | null;
  /** Listed in ADMIN_EMAILS: may use the eval screen. Set per request; never stored. */
  admin?: boolean;
  /** The fixed /grader test account. Set only by the /grader sign-in, never by Google. */
  grader?: boolean;
}

/**
 * One judgement about an answer: a probability, a choice, or a number on a
 * scale. A decision model returns these and no prose, so nothing can be said
 * to a candidate that the app did not write itself.
 */
export interface DecideResult {
  /** The question's own id, e.g. "outcome". */
  id: string;
  kind: 'yes_no' | 'choice' | 'score';
  /** yes/no: how sure, from 0.01 to 0.99. */
  probability?: number;
  /** choice: one of the options that were offered. */
  choice?: string;
  score?: number;
}

/**
 * The line shown between two answers: what was noticed in the last one, in
 * words written by this app, chosen from a closed set of hints.
 */
export interface Hint {
  text: string;
  /** Which reading chose it, for the trace: "outcome=false". */
  why: string;
  /** Every reading of the answer, for the trace and for the report later. */
  codes: Record<string, boolean | string | number | null>;
  /** The question it was about, short enough for a trace line. */
  question: string;
  /** Who decided: the rules, or a model by name. */
  source: string;
}

/** Dev mode: testing switches for the session that typed the dev password. */
export interface DevSettings {
  /** 'staff' sees Team view and every interview; 'user' sees the app as a student does. */
  viewAs: 'staff' | 'user';
  /** No daily cap, whatever viewAs is. */
  noCap: boolean;
  /** Answer time limit in seconds, for testing; normally there is none (warning comes 30 s before, or halfway). */
  maxAnswerSec: number | null;
  /** Main questions per interview, whatever was chosen on the setup screen. */
  mainQuestions: number | null;
  /** Start is enabled without the microphone check. */
  skipMicCheck: boolean;
  /** Make one AI step fail every time, to test retry and the failed-interview path. */
  fail: 'none' | 'interviewer' | 'transcription' | 'report';
}

export const DEV_DEFAULTS: DevSettings = { viewAs: 'staff', noCap: true, maxAnswerSec: null, mainQuestions: null, skipMicCheck: false, fail: 'none' };

/**
 * practice: the question is on screen, reading can be skipped and an answer paused.
 * interview: like a real one, by ear only: no pause, no skip, one repeat per question.
 */
export type InterviewMode = 'practice' | 'interview';
export const INTERVIEW_MODES: InterviewMode[] = ['practice', 'interview'];

/**
 * The shape of the interview being practised, which the mode does not say:
 * standard is the app's own mix of questions and follow-ups; one_way is the
 * recorded-video style interview (shown and spoken question, a fixed time to
 * think, one take, no follow-up). See formats.ts for its rules.
 */
export type InterviewFormat = 'standard' | 'one_way';

/**
 * How senior the target role is, chosen at setup. It sets how deep a question
 * goes and what the report expects of an answer. Absent means it was not said,
 * and the role is judged as an early-career one.
 */
export type RoleLevel = 'intern' | 'entry' | 'mid' | 'senior' | 'lead';
export const ROLE_LEVELS: RoleLevel[] = ['intern', 'entry', 'mid', 'senior', 'lead'];
/** The level's name on screen; the stored value is the id. */
export const ROLE_LEVEL_LABELS: Record<RoleLevel, string> = {
  intern: 'Intern', entry: 'Entry level', mid: 'Mid level', senior: 'Senior', lead: 'Lead or manager',
};
export const isRoleLevel = (v: unknown): v is RoleLevel => typeof v === 'string' && (ROLE_LEVELS as string[]).includes(v);

/** Most main questions one interview can have. */
export const MAX_QUESTIONS = 10;
export const DEFAULT_QUESTIONS = 3;

/** The older way to choose the number of questions; still accepted when starting. */
export type InterviewLength = 'short' | 'standard';
export const MAIN_QUESTIONS: Record<InterviewLength, number> = { short: 3, standard: 5 };

/**
 * What a turn is asking: `opener` (who they are), `motivation` (why this role),
 * `behavioral` (a past situation), `situational` (a hypothetical one), or
 * `closing` (their turn to ask the interviewer). A turn without one, from before
 * types existed, reads as behavioral.
 */
export type QuestionType = 'opener' | 'motivation' | 'behavioral' | 'situational' | 'closing';
/** The subject of a behavioral or situational question; only those two have one. */
export type QuestionTheme = 'conflict' | 'failure' | 'leadership' | 'teamwork' | 'pressure' | 'achievement' | 'other';
export const QUESTION_THEMES: QuestionTheme[] = ['conflict', 'failure', 'leadership', 'teamwork', 'pressure', 'achievement', 'other'];

export const QUESTION_TYPES: QuestionType[] = ['opener', 'motivation', 'behavioral', 'situational', 'closing'];

/** The kinds of questions chosen at setup, in the order they are asked; always includes behavioral. */
export type QuestionMix = QuestionType[];

export type InterviewStatus = 'in_progress' | 'completed' | 'ended_early' | 'failed';

/** Which strategies produced this interview: needed to compare runs later. */
export interface StrategyStamp {
  interviewer: string;
  llm: string;
  stt: string;
  analyzer?: string;
  /** Words the transcriber was told to expect, generated from the target role. */
  keyterms?: string[];
  /** Git commit of the deployed code that ran the interview; absent on older ones. */
  commit?: string | null;
  /** True when that deploy had changes not yet committed. */
  dirty?: boolean;
}

export interface Interview {
  id: string;
  ownerId: string;
  targetRole: string | null;
  mode: InterviewMode;
  /** Absent (null in the database) on interviews started before formats existed: read as standard. */
  format: InterviewFormat;
  /** Main questions planned; follow-ups come on top. */
  questions: number;
  /** The kinds of questions chosen at setup (3 or more questions only); null: the default for the mode. */
  mix?: QuestionMix | null;
  /** Skills read from a pasted job posting, which some questions aim at; null: no posting was given. */
  competencies?: string[] | null;
  /** How senior the target role is; absent or null: not said, judged as early career. */
  level?: RoleLevel | null;
  status: InterviewStatus;
  startedAt: string;
  endedAt: string | null;
  lastActivityAt: string;
  deletedByUser: boolean;
  failureReason: string | null;
  strategies: StrategyStamp;
  /**
   * Set when this interview is a drill: the interview that holds the original
   * attempt at the same question. A drill of a drill points at the original.
   */
  drillInterviewId?: string | null;
  /** The original main question a drill asks again; null on every other interview. */
  drillTurnId?: string | null;
}

import type { ShareParts } from './sharing.ts';

/** A read-only link to a report. Only the hash of its token is stored; `revokedAt` set: the owner turned it off. */
export interface ReportShare {
  id: string;
  interviewId: string;
  ownerId: string;
  tokenHash: string;
  createdAt: string;
  expiresAt: string;
  revokedAt: string | null;
  /** What the link shows; null on links made before the owner could choose (see OLD_LINK_PARTS). */
  parts: ShareParts | null;
}

/** `closing` is the extra turn where the candidate asks the interviewer; it is not a main question. */
export type TurnKind = 'question' | 'follow_up' | 'closing';

export interface Word {
  text: string;
  startMs: number;
  endMs: number;
  /** Set when the speech-to-text provider itself tagged it as a disfluency. */
  filler?: boolean;
}

export interface Answer {
  transcript: string;
  words: Word[];
  audioKey: string | null;
  audioMime: string | null;
  /** Question end → first word. Null when there are no word timings. */
  timeToStartMs: number | null;
  /** First word → Done answering. */
  answerLengthMs: number | null;
  /** Whole recording. */
  durationMs: number | null;
  submittedAt: string;
  /** Whether the turn hit a time limit rather than Done answering. */
  timedOut: boolean;
  /**
   * The voice's pitch through the recording, tracked by the browser (which can
   * decode the audio): one value every `stepMs`, 0 where nothing was voiced.
   * Kept so prosody can be worked out again from new word timings.
   */
  pitch?: PitchTrack | null;
  /**
   * Stretches of the recording where the microphone sent nothing (ms from the
   * start): the voice was lost, not silent. Absent when the browser could not check.
   */
  lostAudio?: { startMs: number; endMs: number }[] | null;
  /** Pitch and pace per phrase, from `pitch` and the word timings. Absent on older answers. */
  prosody?: ProsodySummary | null;
}

export interface PitchTrack {
  stepMs: number;
  hz: number[];
}

/** Tone of voice in numbers: what the report and evals can use without the audio. */
export interface ProsodySummary {
  /** The speaker's usual pitch. */
  medianHz: number;
  /** Typical pitch movement within a phrase, in semitones; low = flat, monotone. Null without enough voiced speech. */
  pitchRange: number | null;
  /** Each stretch of speech between pauses. */
  phrases: { startMs: number; endMs: number; wpm: number | null; pitchRange: number | null }[];
}

export interface Turn {
  id: string;
  interviewId: string;
  /** 0-based order within the interview. */
  index: number;
  kind: TurnKind;
  /** 0-based index of the main question this turn belongs to. */
  mainIndex: number;
  /** What this turn asks. Absent on older turns, which read as behavioral. */
  type?: QuestionType | null;
  /** Subject of a behavioral or situational question; null for every other type. */
  theme?: QuestionTheme | null;
  prompt: string;
  askedAt: string;
  answer: Answer | null;
  /** Closing turn only: what the interviewer answered to the candidate's questions. */
  reply?: string | null;
}

export interface FillerHit {
  phrase: string;
  /** Index into the transcript string. */
  offset: number;
  startMs: number | null;
  endMs: number | null;
}

export interface Measures {
  fillerCount: number;
  fillerPerMinute: number | null;
  fillers: FillerHit[];
  answerLengthMs: number | null;
  timeToStartMs: number | null;
  rambling: { flagged: boolean; quote: string | null; reason: string | null };
  /**
   * The length the question calls for, as the analyzer judged it; a null side is never flagged.
   * In words since analyzer-v7; older reports have it in ms, and the oldest not at all.
   */
  expectedLength?: { minMs: number | null; maxMs: number | null; minWords?: number | null; maxWords?: number | null } | null;
  /** Words said (absent on older reports). */
  wordCount?: number;
  // The next three are missing from reports saved before they were measured.
  /** Words per minute while talking (long pauses left out); null without enough timed words. */
  wordsPerMinute?: number | null;
  /** Silences in the middle of the answer; `after` is the words just before. null without word timings. */
  pauses?: { ms: number; after: string }[] | null;
  /** Words or two-word phrases said twice in a row ("I I", "we had we had"). */
  repeats?: string[];
  /** How much of the recording was lost (see Answer.lostAudio); absent when none or unknown. */
  lostAudioMs?: number;
  flags: {
    fillers: boolean;
    tooShort: boolean;
    tooLong: boolean;
    slowStart: boolean;
    rambling: boolean;
    tooFast?: boolean;
    tooSlow?: boolean;
    longPause?: boolean;
    repeats?: boolean;
  };
}

export type StarElement = 'situation' | 'task' | 'action' | 'result';

/** STAR structure of one answer, 0–3 per element (idea 3; rubric in docs/PLAN-REPORT-INTELLIGENCE.md). */
export interface Star {
  situation: number;
  task: number;
  action: number;
  result: number;
  /** Elements scored 0–1: the coaching hook. */
  missing: StarElement[];
}

/** One delivery observation inferred from measured features (idea 11). Direct wording, no diagnosis. */
export interface DeliverySignal {
  kind: 'nervous' | 'rushed' | 'flat' | 'low_energy' | 'steady';
  label: string;
  detail: string;
  drill: string;
}

/** Whole-interview measures over every answer (idea 2). */
export interface InterviewAggregate {
  answers: number;
  fillerCount: number;
  fillerPerMinute: number | null;
  /** Each filler phrase said across the interview, most first (idea 14): "um ×8, like ×3". */
  fillerCounts: [string, number][];
  medianAnswerLengthMs: number | null;
  medianWpm: number | null;
  wpmRange: [number, number] | null;
  medianTimeToStartMs: number | null;
  pauses: number;
  longestPauseMs: number | null;
  repeats: number;
  pitchRangeST: number | null;
  /** How many answers were flagged for each measure, e.g. { fillers: 2, tooLong: 1 }. */
  flagged: Record<string, number>;
  star: Star | null;
  /** The interview's dominant delivery signals. */
  delivery: DeliverySignal[];
}

/** One point in the History trend chart (idea 14). */
export interface TrendPoint {
  id: string;
  startedAt: string;
  mode: InterviewMode;
  /** One question, asked again: kept in the data so History can mark it, not drawn as a trend point. */
  drill?: boolean;
  score: number | null;
  fillerPerMinute: number | null;
  answerLengthMs: number | null;
  wpm: number | null;
  timeToStartMs: number | null;
  /** Median phrase pitch range in semitones: how much the voice rose and fell. */
  pitchRangeST: number | null;
}

/** One answer in a theme's trend: the result of one interview question on that theme. */
export interface ThemePoint {
  turnId: string;
  interviewId: string;
  startedAt: string;
  /** The answer's 1–5 score, when its report has one. */
  score: number | null;
  fillerPerMinute: number | null;
}

/** A theme's answers over time, oldest first. Shown from two answers up. */
export interface ThemeTrend {
  theme: QuestionTheme;
  points: ThemePoint[];
}

/** What the History screen charts: one point per interview, and one series per theme. */
export interface HistorySummary {
  points: TrendPoint[];
  themes: ThemeTrend[];
  /** The top fix of the newest ready report, so the next interview starts with it in mind (idea 1). */
  topFix: string | null;
}

export interface AnswerFeedback {
  turnId: string;
  /** How well it answered the question, in a sentence. */
  note: string;
  // The next four come from an AI analyzer, and are missing from older reports.
  /** 1 (did not answer) to 5 (excellent). */
  score?: number | null;
  /** What worked. */
  good?: string | null;
  /** The one change that would help most. */
  improve?: string | null;
  /** Words the candidate could say next time; [brackets] where a fact is missing. */
  say?: string | null;
  /** Verbatim transcript excerpts the note refers to (at least one). */
  quotes: string[];
  measures: Measures;
  /** How it sounded (tone, confidence, pace), from an analyzer that listened to the recording. */
  delivery?: string | null;
  /** STAR structure, 0–3 per element. Missing from older reports. */
  star?: Star | null;
  /** Delivery signals derived from the measures (idea 11). Missing from older reports. */
  signals?: DeliverySignal[] | null;
  /** Median phrase pitch range in semitones, when a recording was measured. */
  pitchRangeST?: number | null;
}

export interface Fix {
  turnId: string;
  text: string;
  /** Another answer of theirs that already shows the way (idea 18), when the fix points at one. */
  model?: string | null;
}

export type ReportStatus = 'ready' | 'failed';

export interface Report {
  id: string;
  interviewId: string;
  createdAt: string;
  status: ReportStatus;
  analyzer: string;
  promptVersion: string;
  model: string | null;
  answers: AnswerFeedback[];
  fixes: Fix[];
  /** The overall judgement, in a few sentences. Absent without an AI analyzer. */
  verdict?: string | null;
  /** A stronger way to answer the weakest question. */
  sample?: { turnId: string; text: string } | null;
  /** Data-derived band and confidence beside the prose verdict (idea 4). */
  band?: { label: string; reason: string } | null;
  confidence?: { level: 'low' | 'medium' | 'high'; reason: string } | null;
  /** What came of each skill the job posting asked for; absent when no posting was given. */
  skills?: SkillResult[] | null;
  /** The goal picked at a check-in, before and after it; absent when none was picked. */
  goal?: GoalResult | null;
  /**
   * The previous report's top fix and how this interview did on it (idea 1).
   * Null when there is no earlier ready report to compare with, or none of its
   * fixes can be judged this time.
   */
  lastTime?: {
    /** What the earlier fix said, in the analyzer's words. */
    fix: string;
    result: 'yes' | 'partly' | 'not_yet' | 'no_chance';
    /** One or two sentences on what changed this time, or what to try next. */
    note: string;
    /** The words from one of this interview's answers that show it, word for word. */
    quote?: string | null;
  } | null;
  error: string | null;
}

/** What can be picked at a check-in: only habits the app measures, so the report can give the numbers. */
export type GoalId = 'fillers' | 'shorter' | 'silences' | 'start';

/** The goal picked at a check-in, and its measure on each side of it. */
export interface GoalResult {
  id: GoalId;
  /** How many answers had been given at the check-in. */
  splitAt: number;
  /** Null where it was not measured. */
  before: number | null;
  after: number | null;
}

/**
 * The report so far, asked for in the middle of a practice interview. Built by
 * the same analyzer as the final report, over the answers given up to now, and
 * stored nowhere: the interview carries on and the final report runs afresh
 * over every answer when it ends.
 */
export interface Checkpoint {
  report: Report;
  /** The answers this check-in read. */
  answered: number;
  /** Main questions the interview will ask in all. */
  total: number;
  /** The answered turns, in order: the report's cards need the questions and the words. */
  turns: Turn[];
}

/**
 * `shown`: an answer showed it, and `quote` is from that answer. `asked`: a
 * question aimed at it was answered, and it did not come through. `not_asked`:
 * no question got to it, which is never the candidate's fault.
 */
export interface SkillResult {
  name: string;
  status: 'shown' | 'asked' | 'not_asked';
  /** The answer that showed it, or the first one that was asked about it. */
  turnId?: string | null;
  quote?: string | null;
}

// ---- Grades: one shape for every judgement, human or machine -------------

export type GradeSource = 'rule' | 'ai' | 'user' | 'team';

export type GradeTarget =
  | { kind: 'interview' }
  | { kind: 'turn'; turnId: string }
  | { kind: 'span'; turnId: string; startMs: number | null; endMs: number | null; text?: string }
  | { kind: 'report'; reportId: string }
  | { kind: 'fix'; reportId: string; index: number }
  | { kind: 'note'; reportId: string; turnId: string };

export interface Grade {
  id: string;
  interviewId: string;
  target: GradeTarget;
  source: GradeSource;
  /** Account id for people; strategy/model id for machines. */
  author: string;
  /** e.g. usefulness, filler_count, filler, answer_length_ms, rambling, quality. */
  metric: string;
  score: number | null;
  label: string | null;
  comment: string | null;
  reportId: string | null;
  createdAt: string;
}

// ---- Logs and events -----------------------------------------------------

/** 'eval' is admin reruns and judging: logged, but not counted in an interview's cost. 'reply' is a talk-back answer to one objection. */
export type AiStep = 'question' | 'follow_up' | 'transcription' | 'report' | 'speech' | 'vocabulary' | 'extraction' | 'reply' | 'eval' | 'decision';

export interface AiCall {
  id: string;
  interviewId: string | null;
  step: AiStep;
  provider: string;
  model: string;
  promptVersion: string | null;
  input: string;
  output: string;
  ms: number;
  costUsd: number | null;
  error: string | null;
  createdAt: string;
}

/** Timestamped client or server event: the raw timeline of a trace. */
export interface TraceEvent {
  id: string;
  interviewId: string;
  at: string;
  type: string;
  turnId: string | null;
  data: Record<string, unknown>;
}

/** Everything about one interview: what gets exported and replayed. */
export interface Trace {
  interview: Interview;
  owner: Pick<Account, 'id' | 'email' | 'name'>;
  turns: Turn[];
  reports: Report[];
  grades: Grade[];
  aiCalls: AiCall[];
  events: TraceEvent[];
}

// ---- Evals -----------------------------------------------------------------

/**
 * Everything known about an interview, tagged per answer: what analyzers read,
 * and what an eval run stores so it can be looked at later. Versioned: a new
 * field means a new version.
 */
export interface Packet {
  version: string;
  targetRole: string | null;
  /** packet-v1 had `length` instead of these two. */
  mode?: InterviewMode;
  /** Since packet-v3, and only when it is not the standard format. */
  format?: InterviewFormat;
  /** Since packet-v5, and only when the candidate said how senior the role is. */
  level?: RoleLevel;
  questions?: number;
  length?: InterviewLength;
  /** Only on a mid-interview check-in: the answers so far, and no final score yet. Never stored. */
  partial?: true;
  /** Since packet-v4, and only with a job posting: each skill, and the answers to questions that aimed at it. */
  skills?: PacketSkill[];
  answers: PacketAnswer[];
  /** The previous report's top fix, when the analyzer is asked about it (idea 1). Never stored in the packet itself. */
  lastTime?: { fix: string } | null;
}

export interface PacketSkill {
  /** "S1", "S2"…: the id the analyzer refers to. */
  id: string;
  name: string;
  /** Answer ids ("A1") of the questions that aimed at it; empty: it never came up. */
  askedIn: string[];
}

export interface PacketAnswer {
  /** "A1", "A2"…: the id the analyzer refers to. */
  id: string;
  turnId: string;
  kind: TurnKind;
  /** 1-based main question this answer belongs to. */
  mainQuestion: number;
  /** What the question asked; packet-v2 and older have no field, so read it as behavioral. */
  questionType?: QuestionType;
  /** Subject of a behavioral or situational question. */
  theme?: QuestionTheme | null;
  question: string;
  transcript: string;
  timedOut: boolean;
  timing: { timeToStartMs: number | null; answerLengthMs: number | null; durationMs: number | null };
  /** Where the recording lost the voice (ms from the start); the transcript has gaps there. */
  lostAudio?: { startMs: number; endMs: number }[];
  measured: {
    fillerCount: number;
    fillersPerMinute: number | null;
    fillers: string[];
    wordsPerMinute: number | null;
    /** Silences in the middle: how long, and the words just before. */
    pauses: { ms: number; after: string }[];
    repeats: string[];
    /** Measured problems: fillers, tooShort, tooLong, slowStart, tooFast, tooSlow, longPause, repeats. */
    flags: string[];
  };
  prosody: ProsodySummary | null;
  /** True when this run has the recording itself attached. */
  audio: boolean;
}

/** 'original' is the report the user saw; the others are admin reruns. */
export type EvalKind = 'original' | 'transcript' | 'audio';

export interface EvalJudgement {
  judge: string;
  promptVersion: string;
  /** 1–5: how good the feedback report is overall. */
  score: number | null;
  comment: string;
  /** 1–5 per answered turn: is the note right, specific and useful. */
  answers: { turnId: string; score: number | null; comment: string }[];
  /** 1–5: how good the interviewer's questions and follow-ups were. */
  interviewer: { score: number | null; comment: string };
}

/** A person's scores, 1–5, overall and per answered turn. */
export interface EvalReview {
  overall: number | null;
  answers: Record<string, number | null>;
  by: string;
  at: string;
}

/** One row of the eval screen: one analysis of one interview. */
export interface EvalRun {
  id: string;
  interviewId: string;
  kind: EvalKind;
  createdAt: string;
  /** Account that started the rerun; null for the original. */
  createdBy: string | null;
  /** Git commit of the code that made it. */
  commit: string | null;
  dirty: boolean;
  status: ReportStatus;
  error: string | null;
  analyzer: string;
  promptVersion: string;
  model: string | null;
  /** Transcriber used; for a rerun, the one that transcribed the recordings again. */
  stt: string | null;
  /** What the analyzer was given. */
  packet: Packet | null;
  report: Pick<Report, 'answers' | 'fixes' | 'verdict' | 'sample'> & { quality?: Record<string, number> } | null;
  judge: EvalJudgement | null;
  review: EvalReview | null;
  notes: string;
  /** What the rerun cost (transcription, analysis, judge); null when unknown. */
  costUsd: number | null;
  ms: number | null;
  /** Things that went wrong but did not stop the run (e.g. one answer kept its old transcript). */
  warnings: string[];
}
