// Ports: the only things the core needs from the outside world. Every one is
// a strategy: swap the implementation and nothing in the core changes.
import type {
  Account, AiCall, AiStep, Answer, DecideResult, DevSettings, EvalJudgement, EvalRun, Grade, Interview, InterviewStatus, Packet, QuestionTheme, Report, ReportShare, Role, TraceEvent, Turn, Word,
} from './types.ts';

// ---- AI ------------------------------------------------------------------

export interface ChatMessage {
  role: 'user' | 'assistant';
  content: string;
  /** Recordings sent along with the text. Only some providers accept them (Gemini). */
  attachments?: Attachment[];
}

export interface Attachment {
  /** Said just before the file, e.g. "Recording of A2". */
  label: string;
  mime: string;
  bytes: Uint8Array;
}

/** Tells logging decorators what a call is for. */
export interface CallMeta {
  step: AiStep;
  interviewId: string | null;
  promptVersion: string | null;
}

export interface LlmRequest {
  system: string;
  messages: ChatMessage[];
  /** Ask for a JSON object back. Providers that support a JSON mode use it. */
  json?: boolean;
  maxTokens?: number;
  temperature?: number;
  meta?: CallMeta;
  /** Aborted when the caller gives up (timeout): providers cancel the HTTP call. */
  signal?: AbortSignal;
}

export interface LlmResponse {
  text: string;
  inputTokens: number | null;
  outputTokens: number | null;
  costUsd: number | null;
}

export interface LlmStrategy {
  /** e.g. "anthropic", "openai", "gemini", "deepseek", "mock". */
  readonly provider: string;
  readonly model: string;
  complete(req: LlmRequest): Promise<LlmResponse>;
  /**
   * Optional token streaming: calls `onDelta` with each text fragment as it arrives.
   * Providers without it simply do not stream; callers fall back to `complete` (idea 24).
   */
  completeStream?(req: LlmRequest, onDelta: (text: string) => void): Promise<LlmResponse>;
}

export interface AudioInput {
  bytes: Uint8Array;
  mime: string;
  /** Words likely to be said, for transcribers that can be told what to expect. */
  keyterms?: string[];
}

export interface Transcription {
  transcript: string;
  words: Word[];
  durationMs: number | null;
  costUsd: number | null;
}

export interface SttStrategy {
  readonly provider: string;
  readonly model: string;
  /** True when the transcript keeps "um"/"uh". The report depends on it. */
  readonly keepsFillers: boolean;
  transcribe(audio: AudioInput, meta?: CallMeta, signal?: AbortSignal): Promise<Transcription>;
}

export interface SpeechAudio {
  bytes: Uint8Array;
  mime: string;
  costUsd: number | null;
}

export interface TtsStrategy {
  readonly provider: string;
  readonly model: string;
  synthesize(text: string, meta?: CallMeta, signal?: AbortSignal): Promise<SpeechAudio>;
  /** The audio as the provider sends it, so playback can start before the end is made. */
  stream?(text: string, signal?: AbortSignal): Promise<SpeechStream>;
}

export interface SpeechStream {
  body: ReadableStream<Uint8Array>;
  mime: string;
  costUsd?: number | null;
}

// ---- Interview behaviour ---------------------------------------------------

export interface VocabularyStrategy {
  readonly id: string;
  /** Words a candidate for `role` is likely to say that a transcriber could get wrong. */
  terms(role: string, meta: Pick<CallMeta, 'interviewId'>, signal?: AbortSignal): Promise<string[]>;
}

/**
 * Opens a public web page and returns its HTML, for a pasted link to a job
 * posting. It must refuse anything that is not a public http(s) page, at every
 * redirect, and stop reading a page that is too large.
 */
export interface PageFetcher {
  fetchPage(url: URL, signal: AbortSignal): Promise<string>;
}

/** What a pasted job posting says the interview should probe. */
export interface CompetencyExtraction {
  roleTitle: string | null;
  competencies: string[];
}

/**
 * Reads a job posting into skills before the interview starts, so some
 * questions can aim at them. Optional: without it, no posting can be read.
 */
export interface CompetencyExtractor {
  readonly id: string;
  readonly promptVersion: string;
  extract(posting: string, meta: Pick<CallMeta, 'interviewId'>, signal?: AbortSignal): Promise<CompetencyExtraction>;
}

export interface InterviewContext {
  interview: Interview;
  /** Turns so far, in order, the last one answered. */
  turns: Turn[];
  mainQuestions: number;
  signal?: AbortSignal;
}

export type NextTurn =
  | { kind: 'question' | 'follow_up'; text: string; theme?: QuestionTheme | null }
  | { kind: 'closing'; text: string }
  | { kind: 'end' };

/** Decides and words what the interviewer says next. */
export interface InterviewerStrategy {
  readonly id: string;
  readonly promptVersion: string;
  next(ctx: InterviewContext): Promise<NextTurn>;
  /** Answers what the candidate asked in the closing turn (the last of `turns`), and says goodbye. */
  reply(ctx: InterviewContext): Promise<string>;
}

export interface AnalyzerInput {
  interview: Interview;
  /** Answered turns only, in order. */
  turns: Turn[];
  /** Each answer's recording by turn id, for analyzers that listen. */
  audio?: Map<string, { bytes: Uint8Array; mime: string }>;
  /** What its AI calls are logged as; 'report' unless an eval runs it. */
  step?: AiStep;
  signal?: AbortSignal;
  /** When set (and the LLM can stream), the analyzer streams its reply through this (idea 24). */
  onToken?: (text: string) => void;
  /**
   * A check-in: the interview is only partway through, and the feedback covers
   * the answers given so far. The analyzer must not read the questions it has
   * not seen yet as answers that are missing.
   */
  partial?: boolean;
  /**
   * The candidate's previous report's top fix, when there is one (idea 1): the
   * analyzer answers how this interview did on it. Evals pass nothing.
   */
  lastTime?: { fix: string } | null;
}

export type ReportDraft = Pick<Report, 'answers' | 'fixes' | 'verdict' | 'sample' | 'skills' | 'promptVersion' | 'model'> & {
  /** Optional 1–5 quality judgement per answered turn id; saved as grades. */
  quality?: Record<string, number>;
  /** What was sent to the model. */
  packet?: Packet;
  /** Sum of the AI calls it made, when the provider reports prices. */
  costUsd?: number | null;
  /** How this interview did on the previous report's top fix (idea 1), without the fix text: the simulator attaches that. */
  lastTime?: { result: 'yes' | 'partly' | 'not_yet' | 'no_chance'; note: string; quote?: string | null } | null;
};

/** Turns a finished interview into a report. */
export interface AnalyzerStrategy {
  readonly id: string;
  readonly promptVersion: string;
  /** True when it wants the recordings in `audio`. */
  readonly listens?: boolean;
  analyze(input: AnalyzerInput): Promise<ReportDraft>;
}

export interface JudgeInput {
  interviewId: string;
  packet: Packet;
  report: NonNullable<EvalRun['report']>;
  signal?: AbortSignal;
}

/** One of the fixed questions asked about an answer between two questions. */
export interface DecideQuestion {
  id: string;
  kind: 'yes_no' | 'choice' | 'score';
  text: string;
  /** For a choice: the only answers allowed. */
  options?: readonly string[];
}

export interface DecideInput {
  /** The question that was asked and the answer just given. */
  turn: Turn;
  transcript: string;
  /** The same list every time, from HINT_QUESTIONS. */
  questions: readonly DecideQuestion[];
  signal?: AbortSignal;
}

/**
 * Reads one answer and returns codes, never text. Called between two questions,
 * under a short timeout, with the rules as the fallback.
 */
export interface DeciderStrategy {
  readonly id: string;
  decide(input: DecideInput): Promise<DecideResult[]>;
}

/** Grades an analyzer's report and the interviewer's questions, for evals. */
export interface JudgeStrategy {
  readonly id: string;
  readonly promptVersion: string;
  judge(input: JudgeInput): Promise<EvalJudgement & { costUsd: number | null }>;
}

// ---- Storage ---------------------------------------------------------------

export interface InterviewFilter {
  ownerId?: string;
  includeDeleted?: boolean;
  limit?: number;
  /** Skip this many rows; page through with `limit` (AUDIT-REFRESH §1). */
  offset?: number;
}

/** Main questions left for the day, checked by the insert itself. */
export interface CapGuard {
  /** Count the questions of interviews started at or after this instant… */
  sinceIso: string;
  /** A still-in-progress interview counts all its questions only if it moved since this instant (AUDIT-REFRESH §7). */
  activeSinceIso: string;
  /** …and insert only if the new interview's questions fit under this many. */
  limit: number;
}

export interface FinishInterview {
  status: Exclude<InterviewStatus, 'in_progress'>;
  endedAt: string;
  lastActivityAt?: string;
  failureReason?: string;
}

/** Everything stored about one interview besides the row itself. */
export interface TraceParts {
  turns: Turn[];
  reports: Report[];
  grades: Grade[];
  aiCalls: AiCall[];
  events: TraceEvent[];
}

/**
 * Storage. Writes that can race are conditional and return whether they took
 * effect, so callers never decide on a value another request can change
 * before their write lands (docs/AUDIT.md §1).
 */
export interface Repository {
  getAccount(id: string): Promise<Account | null>;
  getAccountBySubject(subject: string): Promise<Account | null>;
  upsertAccount(a: Account): Promise<void>;
  listAccounts(): Promise<Account[]>;

  createSession(token: string, accountId: string, expiresAt: string): Promise<void>;
  getSession(token: string): Promise<{ accountId: string; expiresAt: string } | null>;
  deleteSession(token: string): Promise<void>;
  /** Dev mode settings of a session; null = off. */
  getDevSettings(token: string): Promise<DevSettings | null>;
  setDevSettings(token: string, settings: DevSettings | null): Promise<void>;
  /**
   * Housekeeping, run on sign-in: deletes expired sessions and their dev
   * settings, stale claims, old rate-limit windows, and — past the retention
   * window — old AI call logs and timeline events (AUDIT-REFRESH §2).
   */
  purgeExpired(nowIso: string, olderThanIso: string, retentionBeforeIso: string): Promise<void>;

  /** Inserts a new interview. With a cap, only while under it; false = the cap refused it. */
  createInterview(i: Interview, cap: CapGuard | null): Promise<boolean>;
  getInterview(id: string): Promise<Interview | null>;
  listInterviews(f: InterviewFilter): Promise<Interview[]>;
  /**
   * The drills of one question (its owner's, not hidden), oldest first, without
   * the source interview itself. A drill of a drill stores the original, so one
   * call finds every later attempt.
   */
  listDrills(sourceInterviewId: string, turnId: string, ownerId: string): Promise<Interview[]>;
  /** How many interviews match the filter, ignoring limit/offset (for accurate counts at scale). */
  countInterviews(f: InterviewFilter): Promise<number>;
  /**
   * Main questions that count toward the cap, over interviews started at or
   * after `sinceIso` that did not fail. `used`: asked. `held`: still to come in
   * interviews in progress and active since `activeSinceIso`.
   */
  questionsUsed(ownerId: string, sinceIso: string, activeSinceIso: string): Promise<{ used: number; held: number }>;
  /**
   * Ends an interview that is still in progress (and, given `ifLastActivityAt`,
   * untouched since then). False = it had already moved on; leave it be.
   */
  finishInterview(id: string, f: FinishInterview, ifLastActivityAt?: string): Promise<boolean>;
  /** Marks activity on an interview in progress. */
  /** Replaces the record of which strategies and settings the interview uses. */
  setStrategies(id: string, strategies: Interview['strategies']): Promise<void>;
  touchInterview(id: string, at: string): Promise<void>;
  /** Hides from the owner's History; one still in progress becomes ended early. */
  hideInterview(id: string, endedAt: string): Promise<void>;
  /** Reverses a hide (the team's copy was never removed). */
  restoreInterview(id: string): Promise<void>;

  /** Adds a turn to an interview in progress. False = it has ended, or that position is taken. */
  addTurn(t: Turn): Promise<boolean>;
  /** Records the answer of a turn not yet answered. False = it already was. */
  answerTurn(turnId: string, answer: Answer): Promise<boolean>;
  /** Replaces the answer of a turn already answered (e.g. to add its pitch track). False = it is not answered. */
  updateAnswer(turnId: string, answer: Answer): Promise<boolean>;
  /** Saves what the interviewer answered in the closing turn. */
  setReply(turnId: string, reply: string): Promise<void>;
  listTurns(interviewId: string): Promise<Turn[]>;
  /** Turns and reports of many interviews in two queries (per chunk). */
  turnsAndReports(ids: string[]): Promise<Map<string, { turns: Turn[]; reports: Report[] }>>;

  saveReport(r: Report): Promise<void>;
  listReports(interviewId: string): Promise<Report[]>;

  saveGrade(g: Grade): Promise<void>;
  /** Many grades in one round trip. */
  saveGrades(gs: Grade[]): Promise<void>;
  listGrades(interviewId: string): Promise<Grade[]>;
  /** Every user self-rating and disagreement, and the replies to them, for the read-only staff views (talk-back). */
  listUserGrades(): Promise<Grade[]>;
  /** For the team view: each interview's latest usefulness rating by its owner. */
  latestRatings(): Promise<Map<string, number>>;

  saveAiCall(c: AiCall): Promise<void>;
  listAiCalls(interviewId: string): Promise<AiCall[]>;
  /** For the team summary: sum of cost per interview. */
  aiCostByInterview(): Promise<Map<string, number>>;

  saveEvent(e: TraceEvent): Promise<void>;
  listEvents(interviewId: string): Promise<TraceEvent[]>;

  /** Turns, reports, grades, AI calls and events of many interviews in a few queries. */
  traceParts(ids: string[]): Promise<Map<string, TraceParts>>;

  /**
   * Takes an exclusive claim on `key` (e.g. "report:<id>"), or takes one over
   * that was last taken before `staleBeforeIso`. False = someone else holds it.
   */
  claim(key: string, owner: string, atIso: string, staleBeforeIso: string): Promise<boolean>;
  release(key: string, owner: string): Promise<void>;

  /**
   * Counts one use of `key` in the window starting at `windowStart` (a later
   * window resets the count). False = the limit was already reached, nothing counted.
   */
  hit(key: string, limit: number, windowStart: string): Promise<boolean>;
  /** Gives back one use counted by `hit` (e.g. a paid step that then failed). */
  refund(key: string): Promise<void>;
  resetHits(key: string): Promise<void>;

  /**
   * Erases one interview and all its child rows. Questions asked and AI money
   * spent since `daySinceIso` still count against the owner's daily limits.
   */
  deleteInterview(id: string, daySinceIso: string): Promise<void>;
  /** Deletes an account and everything it owns (interviews and all child rows) — self-serve erasure. */
  purgeOwner(ownerId: string): Promise<void>;
  /** Sum of AI call cost for this owner's interviews since `sinceIso` (excludes eval reruns). */
  costTodayByOwner(ownerId: string, sinceIso: string): Promise<number>;

  /** Inserts an eval run, or replaces one with the same id. */
  saveEvalRun(r: EvalRun): Promise<void>;
  getEvalRun(id: string): Promise<EvalRun | null>;
  /** All runs of these interviews, oldest first. */
  listEvalRuns(interviewIds: string[]): Promise<EvalRun[]>;
  /** Changes only the given fields, so two people editing one row do not undo each other. */
  updateEvalRun(id: string, patch: Partial<Pick<EvalRun, 'notes' | 'review' | 'judge'>>): Promise<void>;

  createShare(s: ReportShare): Promise<void>;
  getShareByTokenHash(hash: string): Promise<ReportShare | null>;
  /** One interview's links, newest first. */
  listShares(interviewId: string): Promise<ReportShare[]>;
  /** Turns a link off. False: no such link of this owner's that is still on. */
  revokeShare(id: string, ownerId: string, at: string): Promise<boolean>;
}

export interface BlobStore {
  put(key: string, bytes: Uint8Array, mime: string): Promise<void>;
  get(key: string): Promise<{ bytes: Uint8Array; mime: string } | null>;
  /** Removes one object (e.g. one recording). */
  remove(key: string): Promise<void>;
  /** Removes every object under a prefix (e.g. all recordings of an interview). */
  removePrefix(prefix: string): Promise<void>;
}

// ---- Environment ---------------------------------------------------------

export interface Clock {
  now(): Date;
}

export interface IdGenerator {
  next(): string;
}

export interface RolePolicy {
  roleFor(email: string): Role;
  /** May use the eval screen (ADMIN_EMAILS). */
  isAdmin?(email: string): boolean;
}

export type { Answer };
