// Ports: the only things the core needs from the outside world. Every one is
// a strategy: swap the implementation and nothing in the core changes.
import type {
  Account, AiCall, AiStep, Answer, DevSettings, Grade, Interview, Report, Role, TraceEvent, Turn, Word,
} from './types.ts';

// ---- AI ------------------------------------------------------------------

export interface ChatMessage {
  role: 'user' | 'assistant';
  content: string;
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
}

export interface AudioInput {
  bytes: Uint8Array;
  mime: string;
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
  transcribe(audio: AudioInput, meta?: CallMeta): Promise<Transcription>;
}

export interface SpeechAudio {
  bytes: Uint8Array;
  mime: string;
  costUsd: number | null;
}

export interface TtsStrategy {
  readonly provider: string;
  readonly model: string;
  synthesize(text: string, meta?: CallMeta): Promise<SpeechAudio>;
}

// ---- Interview behaviour ---------------------------------------------------

export interface InterviewContext {
  interview: Interview;
  /** Turns so far, in order, the last one answered. */
  turns: Turn[];
  mainQuestions: number;
}

export type NextTurn =
  | { kind: 'question' | 'follow_up'; text: string }
  | { kind: 'end' };

/** Decides and words what the interviewer says next. */
export interface InterviewerStrategy {
  readonly id: string;
  readonly promptVersion: string;
  next(ctx: InterviewContext): Promise<NextTurn>;
}

export interface AnalyzerInput {
  interview: Interview;
  /** Answered turns only, in order. */
  turns: Turn[];
}

export type ReportDraft = Pick<Report, 'answers' | 'fixes' | 'promptVersion' | 'model'> & {
  /** Optional 1–5 quality judgement per answered turn id; saved as grades. */
  quality?: Record<string, number>;
};

/** Turns a finished interview into a report. */
export interface AnalyzerStrategy {
  readonly id: string;
  readonly promptVersion: string;
  analyze(input: AnalyzerInput): Promise<ReportDraft>;
}

// ---- Storage ---------------------------------------------------------------

export interface InterviewFilter {
  ownerId?: string;
  includeDeleted?: boolean;
  limit?: number;
}

export interface Repository {
  getAccount(id: string): Promise<Account | null>;
  getAccountBySubject(subject: string): Promise<Account | null>;
  upsertAccount(a: Account): Promise<void>;
  listAccounts(): Promise<Account[]>;

  createSession(token: string, accountId: string, expiresAt: string): Promise<void>;
  getSession(token: string): Promise<{ accountId: string; expiresAt: string } | null>;
  deleteSession(token: string): Promise<void>;
  /** Dev mode state of a session: its settings (null = off) and wrong password guesses. */
  getDevSession(token: string): Promise<{ settings: DevSettings | null; failures: number }>;
  setDevSettings(token: string, settings: DevSettings | null): Promise<void>;
  /** Counts a wrong dev password guess; returns the new total. */
  addDevFailure(token: string): Promise<number>;

  saveInterview(i: Interview): Promise<void>;
  getInterview(id: string): Promise<Interview | null>;
  listInterviews(f: InterviewFilter): Promise<Interview[]>;
  /** Interviews started at or after `sinceIso` that count toward the cap. */
  countStartedSince(ownerId: string, sinceIso: string): Promise<number>;

  saveTurn(t: Turn): Promise<void>;
  listTurns(interviewId: string): Promise<Turn[]>;

  saveReport(r: Report): Promise<void>;
  listReports(interviewId: string): Promise<Report[]>;

  saveGrade(g: Grade): Promise<void>;
  listGrades(interviewId: string): Promise<Grade[]>;

  saveAiCall(c: AiCall): Promise<void>;
  listAiCalls(interviewId: string): Promise<AiCall[]>;
  /** For the team summary: sum of cost per interview. */
  aiCostByInterview(): Promise<Map<string, number>>;

  saveEvent(e: TraceEvent): Promise<void>;
  listEvents(interviewId: string): Promise<TraceEvent[]>;
}

export interface BlobStore {
  put(key: string, bytes: Uint8Array, mime: string): Promise<void>;
  get(key: string): Promise<{ bytes: Uint8Array; mime: string } | null>;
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
}

export type { Answer };
