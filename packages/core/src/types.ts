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
}

/** Dev mode: testing switches for the session that typed the dev password. */
export interface DevSettings {
  /** 'staff' sees Team view and every interview; 'user' sees the app as a student does. */
  viewAs: 'staff' | 'user';
  /** No daily cap, whatever viewAs is. */
  noCap: boolean;
  /** Answer time limit in seconds instead of 180 (warning comes 30 s before, or halfway). */
  maxAnswerSec: number | null;
  /** Main questions per interview instead of 3 or 5. */
  mainQuestions: number | null;
  /** Start is enabled without the microphone check. */
  skipMicCheck: boolean;
  /** Make one AI step fail every time, to test retry and the failed-interview path. */
  fail: 'none' | 'interviewer' | 'transcription' | 'report';
}

export const DEV_DEFAULTS: DevSettings = { viewAs: 'staff', noCap: true, maxAnswerSec: null, mainQuestions: null, skipMicCheck: false, fail: 'none' };

export type InterviewLength = 'short' | 'standard';
export const MAIN_QUESTIONS: Record<InterviewLength, number> = { short: 3, standard: 5 };

export type InterviewStatus = 'in_progress' | 'completed' | 'ended_early' | 'failed';

/** Which strategies produced this interview: needed to compare runs later. */
export interface StrategyStamp {
  interviewer: string;
  llm: string;
  stt: string;
  analyzer?: string;
  /** Words the transcriber was told to expect, generated from the target role. */
  keyterms?: string[];
}

export interface Interview {
  id: string;
  ownerId: string;
  targetRole: string | null;
  length: InterviewLength;
  status: InterviewStatus;
  startedAt: string;
  endedAt: string | null;
  lastActivityAt: string;
  deletedByUser: boolean;
  failureReason: string | null;
  strategies: StrategyStamp;
}

export type TurnKind = 'question' | 'follow_up';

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
  /** Whether the turn hit the 3:00 limit rather than Done answering. */
  timedOut: boolean;
}

export interface Turn {
  id: string;
  interviewId: string;
  /** 0-based order within the interview. */
  index: number;
  kind: TurnKind;
  /** 0-based index of the main question this turn belongs to. */
  mainIndex: number;
  prompt: string;
  askedAt: string;
  answer: Answer | null;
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
  // The next three are missing from reports saved before they were measured.
  /** Words per minute while talking (long pauses left out); null without enough timed words. */
  wordsPerMinute?: number | null;
  /** Silences in the middle of the answer; `after` is the words just before. null without word timings. */
  pauses?: { ms: number; after: string }[] | null;
  /** Words or two-word phrases said twice in a row ("I I", "we had we had"). */
  repeats?: string[];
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

export interface AnswerFeedback {
  turnId: string;
  /** How well it answered the question. */
  note: string;
  /** Verbatim transcript excerpts the note refers to (at least one). */
  quotes: string[];
  measures: Measures;
}

export interface Fix {
  turnId: string;
  text: string;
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
  error: string | null;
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

export type AiStep = 'question' | 'follow_up' | 'transcription' | 'report' | 'speech' | 'vocabulary';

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
