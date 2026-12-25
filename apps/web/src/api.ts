// Model layer: the only place that talks to the server. Every screen goes
// through these functions, so the HTTP shape lives in one file.
import type {
  Account, AiCall, Checkpoint, CompetencyExtraction, DevSettings, Grade, Hint, HistorySummary, Interview, InterviewFormat, InterviewMode, QuestionType, Report, RoleLevel, Trace, TraceEvent, TrendPoint, Turn,
} from '@isim/core';

import type { DrillComparison } from '@isim/core/drill';

import type { TeamRow } from '@isim/core/team';
import type { EvalBoard, RerunKind } from '@isim/core/evals';
import type { EvalReview, EvalRun, NewShare, ShareListing, ShareParts, SharedView } from '@isim/core';
export { isAdmin, isGrader, isStaff } from '@isim/core/access';
export type { EvalBoard, EvalInterview, RerunKind } from '@isim/core/evals';
export type { EvalReview, EvalRun };
export { summarizeTeam, type TeamRow, type TeamSummary } from '@isim/core/team';

export type { Account, AiCall, Checkpoint, DevSettings, Grade, HistorySummary, Interview, InterviewFormat, Report, Trace, TraceEvent, TrendPoint, Turn };
export type { ShareListing, ShareParts, SharedView };
/** A share link's token, or the sample. */
export type SharedSource = { token: string } | { sample: true };
const sharedBase = (s: SharedSource) => ('token' in s ? `/api/share/${encodeURIComponent(s.token)}` : '/api/sample');
export type { QuestionTheme, QuestionType, ThemePoint, ThemeTrend } from '@isim/core';

/** Main questions today: `held` are still to come in an unfinished interview. */
export interface CapStatus { exempt: boolean; limit: number; used: number; held: number; remaining: number; resetsAt: string }
export interface ClientConfig { serverTts: boolean; sttKeepsFillers: boolean; maxAnswerMs: number; warnAtMs: number; [k: string]: unknown }
export interface Me { account: Account; cap: CapStatus; config: ClientConfig }
export interface InterviewView { interview: Interview; turns: Turn[]; report: Report | null; rating: Grade | null; feedback: Grade[] }
export interface TalkBackResult { grade: Grade; reply: Grade | null; replyFailed: 'cap' | 'budget' | 'model' | null }
export interface AnswerResult { interview: Interview; answered: Turn; next: Turn | null; hint?: Hint | null }
export type { Hint } from '@isim/core';
export interface StreamHandlers { onToken?: (t: string) => void; onPhase?: (p: string) => void }

/** How long a request may take before the client gives up (AUDIT 3.6). */
const TIMEOUT_MS = { default: 30_000, upload: 120_000, report: 300_000, eval: 300_000 } as const;
/** Timeline events one page load sends per interview, at most; the server also caps them. */
const EVENTS_PER_INTERVIEW = 300;
const eventCounts = new Map<string, number>();

/** A failed request, with the server's error code (see DomainError). */
export class ApiError extends Error {
  constructor(readonly status: number, readonly code: string, message: string, readonly details: Record<string, unknown> | null = null) {
    super(message);
  }
}

async function request<T>(method: string, path: string, body?: unknown, timeoutMs: number = TIMEOUT_MS.default): Promise<T> {
  const init: RequestInit = { method, headers: { 'x-requested-with': 'isim' }, credentials: 'same-origin', signal: AbortSignal.timeout(timeoutMs) };
  if (body instanceof FormData) init.body = body;
  else if (body !== undefined) {
    init.body = JSON.stringify(body);
    (init.headers as Record<string, string>)['content-type'] = 'application/json';
  }
  let res: Response;
  try {
    res = await fetch(path, init);
  } catch (e) {
    if (e instanceof DOMException && e.name === 'TimeoutError') {
      throw new ApiError(0, 'timeout', 'The server took too long to answer. Please try again.');
    }
    throw new ApiError(0, 'network', 'Could not reach the server. Check your connection and try again.');
  }
  const type = res.headers.get('content-type') ?? '';
  const data = type.startsWith('application/json') ? await res.json().catch(() => null) : null;
  if (!res.ok) {
    const e = data?.error;
    throw new ApiError(res.status, e?.code ?? 'http', e?.message ?? `The server answered ${res.status}.`, e?.details ?? null);
  }
  return data as T;
}

/**
 * A server-sent-events reply: `phase` and `token` events stream in, the last one
 * (named by `done`) is the result, and an `error` event is thrown as it arrives.
 * Shared by the report and the check-in, which answer in the same shape.
 */
async function streamed<T>(path: string, body: unknown, done: string, handlers: StreamHandlers, what: string, signal?: AbortSignal): Promise<T> {
  const res = await fetch(path, {
    method: 'POST', credentials: 'same-origin', signal,
    headers: { 'x-requested-with': 'isim', 'content-type': 'application/json' }, body: JSON.stringify(body),
  });
  if (!res.ok || !res.body) {
    const data = await res.json().catch(() => null);
    throw new ApiError(res.status, data?.error?.code ?? 'http', data?.error?.message ?? `The server answered ${res.status}.`);
  }
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = '';
  let result: T | null = null;
  for (;;) {
    const { done: end, value } = await reader.read();
    if (end) break;
    buf += dec.decode(value, { stream: true });
    let i: number;
    while ((i = buf.indexOf('\n\n')) >= 0) {
      const chunk = buf.slice(0, i); buf = buf.slice(i + 2);
      let event = 'message', data = '';
      for (const line of chunk.split('\n')) {
        if (line.startsWith('event:')) event = line.slice(6).trim();
        else if (line.startsWith('data:')) data += line.slice(5).trim();
      }
      if (!data) continue;
      const parsed = JSON.parse(data) as { t?: string; phase?: string; code?: string; message?: string };
      if (event === 'token') handlers.onToken?.(parsed.t ?? '');
      else if (event === 'phase') handlers.onPhase?.(parsed.phase ?? '');
      else if (event === done) result = parsed as T;
      else if (event === 'error') throw new ApiError(0, parsed.code ?? 'http', parsed.message ?? `${what} could not be written.`);
    }
  }
  if (result === null) throw new ApiError(0, 'network', `${what} stream ended without an answer.`);
  return result;
}

export const api = {
  authConfig: () => request<{ google: boolean; dev: boolean }>('GET', '/auth/config'),
  devSignIn: (email: string, name: string) => request<{ account: Account }>('POST', '/auth/dev', { email, name }),
  signOut: () => request<{ ok: true }>('POST', '/auth/logout'),

  me: () => request<Me>('GET', '/api/me'),
  acceptNotice: () => request<{ account: Account }>('POST', '/api/notice'),
  erase: (confirm: string) => request<{ ok: true }>('POST', '/api/me/erase', { confirm }),

  /**
   * Starts an interview; when the role is the dev password, unlocks dev mode
   * instead. `drillOf` asks one earlier question again (docs/plan/3-drill.md),
   * and `format` picks the one-way format (docs/plan/8-formats.md).
   */
  start: (opts: { targetRole: string; mode: InterviewMode; questions: number; drillOf?: { interviewId: string; turnId: string }; format?: InterviewFormat; mix?: QuestionType[]; competencies?: string[]; roleTitle?: string | null; level?: RoleLevel | null }) =>
    request<{ interview: Interview; turn: Turn; cap: CapStatus } | { dev: DevSettings }>('POST', '/api/interviews', opts),
  /** The skills and job title in a pasted posting; an empty list when it could not be read. */
  readPosting: (posting: string) => request<CompetencyExtraction>('POST', '/api/job-posting', { posting }),
  /** Every attempt at the question a drill repeats; null when it is not a drill or its source is gone. */
  drillComparison: (id: string) => request<{ comparison: DrillComparison | null }>('GET', `/api/interviews/${encodeURIComponent(id)}/drill`),
  history: () => request<{ interviews: Interview[] }>('GET', '/api/interviews'),
  historySummary: () => request<HistorySummary>('GET', '/api/history/summary'),
  topFix: () => request<{ topFix: string | null }>('GET', '/api/history/topfix'),
  view: (id: string) => request<InterviewView>('GET', `/api/interviews/${encodeURIComponent(id)}`),
  remove: (id: string) => request<{ ok: true }>('DELETE', `/api/interviews/${encodeURIComponent(id)}`),
  deletePermanently: (id: string) => request<{ ok: true }>('DELETE', `/api/interviews/${encodeURIComponent(id)}/permanently`),
  restore: (id: string) => request<{ ok: true }>('POST', `/api/interviews/${encodeURIComponent(id)}/restore`),

  // Read-only links to a report.
  createShare: (id: string, days: number, parts: ShareParts) => request<NewShare>('POST', `/api/interviews/${encodeURIComponent(id)}/shares`, { days, parts }),
  sharedView: (s: SharedSource) => request<{ view: SharedView; keepsFillers: boolean }>('GET', sharedBase(s)),
  sharedAudioUrl: (s: SharedSource, turnId: string) => `${sharedBase(s)}/turns/${encodeURIComponent(turnId)}/audio`,
  shares: (id: string) => request<{ shares: ShareListing[] }>('GET', `/api/interviews/${encodeURIComponent(id)}/shares`),
  revokeShare: (shareId: string) => request<{ ok: true }>('DELETE', `/api/shares/${encodeURIComponent(shareId)}`),

  /** The recording and the answer itself; what the browser works out from it follows in `answerNumbers`. */
  answer: (id: string, a: { turnId: string; audio: Blob; recordingMs: number; timedOut: boolean; hints: boolean; ending?: boolean }) => {
    const f = new FormData();
    f.set('turnId', a.turnId);
    f.set('recordingMs', String(Math.round(a.recordingMs)));
    f.set('timedOut', String(a.timedOut));
    if (!a.hints) f.set('hints', 'false');
    if (a.ending) f.set('ending', 'true');
    f.set('audio', a.audio, `answer.${a.audio.type.includes('mp4') ? 'mp4' : a.audio.type.includes('ogg') ? 'ogg' : 'webm'}`);
    return request<AnswerResult>('POST', `/api/interviews/${encodeURIComponent(id)}/answer`, f, TIMEOUT_MS.upload);
  },
  /** A typed answer, for the AI Grader account only (the server refuses it from any other). */
  answerTyped: (id: string, a: { turnId: string; text: string; timedOut: boolean; hints: boolean; ending?: boolean }) => {
    const f = new FormData();
    f.set('turnId', a.turnId);
    f.set('text', a.text);
    f.set('timedOut', String(a.timedOut));
    if (!a.hints) f.set('hints', 'false');
    if (a.ending) f.set('ending', 'true');
    return request<AnswerResult>('POST', `/api/interviews/${encodeURIComponent(id)}/answer`, f, TIMEOUT_MS.upload);
  },
  end: (id: string) => request<{ interview: Interview }>('POST', `/api/interviews/${encodeURIComponent(id)}/end`),
  report: (id: string, force = false) => request<{ report: Report }>('POST', `/api/interviews/${encodeURIComponent(id)}/report`, { force }, TIMEOUT_MS.report),
  /** Streamed report (idea 24): phases, live token counts, then the report. */
  reportStream: (id: string, handlers: StreamHandlers = {}, force = false, signal?: AbortSignal): Promise<Report> =>
    streamed<Report>(`/api/interviews/${encodeURIComponent(id)}/report/stream`, { force }, 'report', handlers, 'The report', signal),
  /** The same stream for a mid-interview check-in: the report so far, and nothing stored. */
  checkpointStream: (id: string, handlers: StreamHandlers = {}, signal?: AbortSignal): Promise<Checkpoint> =>
    streamed<Checkpoint>(`/api/interviews/${encodeURIComponent(id)}/checkpoint/stream`, {}, 'checkpoint', handlers, 'The check-in', signal),
  rate: (id: string, score: number, comment: string) =>
    request<{ grade: Grade }>('POST', `/api/interviews/${encodeURIComponent(id)}/rating`, { score, comment }),
  /** The user's own 1–5 for one answer, asked before our scores are shown (talk-back). */
  selfRate: (id: string, turnId: string, score: number) =>
    request<{ grade: Grade }>('POST', `/api/interviews/${encodeURIComponent(id)}/self-rating`, { turnId, score }),
  /** "I disagree" or "What do you mean?" on a fix or a note, and the short reply if one comes. */
  talkBack: (id: string, body: { target: { kind: 'fix'; reportId: string; index: number } | { kind: 'note'; reportId: string; turnId: string }; kind: 'disagree' | 'clarify'; comment?: string }) =>
    request<TalkBackResult>('POST', `/api/interviews/${encodeURIComponent(id)}/talk-back`, body),
  audioUrl: (id: string, turnId: string) => `/api/interviews/${encodeURIComponent(id)}/turns/${encodeURIComponent(turnId)}/audio`,
  /** Streamed server speech, for an <audio src>: it starts playing as the first bytes arrive. */
  ttsUrl: (text: string) => `/api/tts?text=${encodeURIComponent(text)}`,

  /** Fire-and-forget timeline event; never blocks or fails the interview. */
  event: (id: string, type: string, turnId?: string | null, data?: Record<string, unknown>) => {
    const n = (eventCounts.get(id) ?? 0) + 1;
    eventCounts.set(id, n);
    if (n > EVENTS_PER_INTERVIEW) return;
    request('POST', `/api/interviews/${encodeURIComponent(id)}/events`, { type, turnId: turnId ?? null, data }).catch(() => {});
  },

  devUnlock: (password: string) => request<{ dev: DevSettings }>('POST', '/api/dev/unlock', { password }),
  devInfo: () => request<DevInfo>('GET', '/api/dev'),
  devSave: (s: Partial<DevSettings>) => request<{ settings: DevSettings }>('PUT', '/api/dev', s),
  devResetNotice: () => request<{ ok: true }>('POST', '/api/dev/reset-notice'),
  devExit: () => request<{ ok: true }>('POST', '/api/dev/exit'),

  teamRows: () => request<{ rows: TeamRow[] }>('GET', '/api/team/interviews'),
  grade: (id: string, body: { target: Grade['target']; metric: string; score?: number; comment?: string }) =>
    request<{ grade: Grade }>('POST', `/api/team/interviews/${encodeURIComponent(id)}/grades`, body),
  trace: (id: string) => request<Trace>('GET', `/api/team/interviews/${encodeURIComponent(id)}/trace`),
  /** Read-only: every self-rating, objection and reply, for the team and eval screens. */
  userFeedback: () => request<{ grades: Grade[] }>('GET', '/api/team/user-feedback'),
  exportUrl: '/api/team/export',

  /**
   * Sends the pitch track of an answer and the stretches its microphone lost,
   * after the answer itself. Never rejects: resolves to whether they were stored.
   */
  answerNumbers: (id: string, turnId: string, numbers: { pitch?: unknown; lostAudio?: { startMs: number; endMs: number }[] }): Promise<boolean> =>
    request('POST', `/api/interviews/${encodeURIComponent(id)}/turns/${encodeURIComponent(turnId)}/pitch`, numbers).then(() => true, () => false),

  evalBoard: (offset = 0) => request<EvalBoard>('GET', `/api/eval?offset=${offset}`),
  evalRerun: (interviewId: string, kinds: RerunKind[]) =>
    request<{ runs: EvalRun[] }>('POST', `/api/eval/interviews/${encodeURIComponent(interviewId)}/rerun`, { kinds }, TIMEOUT_MS.eval),
  evalJudge: (runId: string) => request<{ run: EvalRun }>('POST', `/api/eval/runs/${encodeURIComponent(runId)}/judge`, {}, TIMEOUT_MS.eval),
  evalUpdate: (runId: string, patch: { notes?: string; review?: Pick<EvalReview, 'overall' | 'answers'> }) =>
    request<{ run: EvalRun }>('PUT', `/api/eval/runs/${encodeURIComponent(runId)}`, patch),
};

export interface DevInfo {
  settings: DevSettings;
  account: Account;
  cap: CapStatus;
  limits: { maxAnswerMs: number; warnAtMs: number };
  server: {
    strategies: Record<string, string>; simulator: Record<string, number | string>; serverTts: boolean; sttKeepsFillers: boolean;
    googleSignIn: boolean; devSignIn: boolean; publicUrl: string | null; envKeys: string[];
  };
  counts: { accounts: number; interviews: number; mine: number };
}
