// The application layer: every use case in the spec, as plain async methods.
// HTTP, CLI and MCP adapters call these and add nothing but transport.
import { loggedLlm, loggedStt, retryOnce, withTimeout, type AiCallSink } from './decorators.ts';
import { DomainError, errorMessage } from './errors.ts';
import { timingFromWords } from './measures.ts';
import type {
  AnalyzerStrategy, AudioInput, BlobStore, Clock, IdGenerator, InterviewerStrategy, Repository, RolePolicy, SttStrategy,
} from './ports.ts';
import { dayBounds } from './time.ts';
import {
  MAIN_QUESTIONS, type Account, type Grade, type GradeTarget, type Interview, type InterviewLength, type Report,
  type Trace, type TraceEvent, type Turn, type Word,
} from './types.ts';

export interface SimulatorConfig {
  dailyCap: number;
  /** Time zone that defines a "calendar day" for the cap. */
  capTimeZone: string;
  /** In-progress interviews idle this long are shown as ended early. */
  staleAfterMs: number;
  aiTimeoutMs: number;
  reportTimeoutMs: number;
  maxAnswerMs: number;
}

export const DEFAULT_CONFIG: SimulatorConfig = {
  dailyCap: 3,
  capTimeZone: 'America/New_York',
  staleAfterMs: 15 * 60_000,
  aiTimeoutMs: 20_000,
  reportTimeoutMs: 50_000,
  maxAnswerMs: 180_000,
};

export interface SimulatorDeps {
  repo: Repository;
  blobs: BlobStore;
  clock: Clock;
  ids: IdGenerator;
  roles: RolePolicy;
  interviewer: InterviewerStrategy;
  analyzer: AnalyzerStrategy;
  /** Optional: only needed for voice answers. */
  stt?: SttStrategy;
  config?: Partial<SimulatorConfig>;
  /** Called on each retry; handy for metrics. */
  onRetry?: (step: string, error: unknown) => void;
}

export interface CapStatus {
  exempt: boolean;
  limit: number;
  used: number;
  remaining: number;
  resetsAt: string;
}

export interface AnswerInput {
  turnId: string;
  /** Voice answer. */
  audio?: AudioInput;
  /** Typed answer (agents, CLI, tests). The web UI never sends one. */
  text?: string;
  /** Length of the recording, from question end to Done answering. */
  recordingMs?: number | null;
  /** True when the 3:00 limit ended the turn. */
  timedOut?: boolean;
}

export interface AnswerResult {
  interview: Interview;
  answered: Turn;
  next: Turn | null;
}

export interface InterviewView {
  interview: Interview;
  turns: Turn[];
  report: Report | null;
  rating: Grade | null;
}

export interface TeamRow {
  interview: Interview;
  owner: Pick<Account, 'id' | 'email' | 'name'>;
  rating: number | null;
  costUsd: number;
}

export interface TeamSummary {
  started: number;
  completed: number;
  failed: number;
  endedEarly: number;
  averageRating: number | null;
  averageCostUsd: number | null;
}

const isStaff = (a: Account) => a.dev ? a.dev.viewAs === 'staff' : a.role === 'team' || a.role === 'instructor';

/** Dev mode "make this step fail": thrown inside the retry so the real failure path runs. */
function simulateFailure(account: Account | undefined, step: 'interviewer' | 'transcription' | 'report'): void {
  if (account?.dev?.fail === step) throw new Error(`Simulated ${step} outage (dev mode)`);
}
const EVENT_TYPES = new Set([
  'question_shown', 'question_spoken', 'recording_started', 'speech_detected', 'warning_shown', 'answer_done',
  'answer_timeout', 'transcript_hidden', 'transcript_shown', 'mic_error', 'tts_error', 'upload_error', 'page_hidden', 'page_visible', 'client_error',
]);

export class Simulator {
  readonly config: SimulatorConfig;
  private readonly repo: Repository;
  private readonly stt?: SttStrategy;

  constructor(private readonly deps: SimulatorDeps) {
    this.config = { ...DEFAULT_CONFIG, ...deps.config };
    this.repo = deps.repo;
    // Every transcription is logged; LLM logging is applied where the LLM is built.
    this.stt = deps.stt ? loggedStt(deps.stt, this.aiSink) : undefined;
  }

  /** Sink for AI call logs; also used to wrap LLMs before they are given to strategies. */
  readonly aiSink: AiCallSink = async (c) => {
    await this.repo.saveAiCall({ ...c, id: this.deps.ids.next(), createdAt: this.now() });
  };

  /** Wraps an LLM so its calls go to this simulator's AI call log. */
  static withLogging = loggedLlm;

  private now(): string {
    return this.deps.clock.now().toISOString();
  }

  // ---- Accounts ------------------------------------------------------------

  /** Called after the identity provider vouches for the user. */
  async signIn(identity: { subject: string; email: string; name: string }): Promise<Account> {
    const role = this.deps.roles.roleFor(identity.email);
    const existing = await this.repo.getAccountBySubject(identity.subject);
    const account: Account = existing
      ? { ...existing, email: identity.email, name: identity.name || existing.name, role }
      : {
        id: this.deps.ids.next(), subject: identity.subject, email: identity.email, name: identity.name || identity.email,
        role, createdAt: this.now(), noticeAcceptedAt: null,
      };
    await this.repo.upsertAccount(account);
    return account;
  }

  async acceptNotice(account: Account): Promise<Account> {
    if (account.noticeAcceptedAt) return account;
    const updated = { ...account, noticeAcceptedAt: this.now() };
    await this.repo.upsertAccount(updated);
    return updated;
  }

  async capStatus(account: Account): Promise<CapStatus> {
    const { start, next } = dayBounds(this.deps.clock.now(), this.config.capTimeZone);
    const used = await this.repo.countStartedSince(account.id, start.toISOString());
    const limit = this.config.dailyCap;
    return { exempt: isStaff(account) || !!account.dev?.noCap, limit, used, remaining: Math.max(0, limit - used), resetsAt: next.toISOString() };
  }

  // ---- Interview -------------------------------------------------------------

  async start(account: Account, opts: { targetRole?: string | null; length?: InterviewLength }): Promise<{ interview: Interview; turn: Turn }> {
    if (!account.noticeAcceptedAt) throw new DomainError('notice_required', 'Please read and accept the recording notice first.');
    const cap = await this.capStatus(account);
    if (!cap.exempt && cap.remaining <= 0) {
      throw new DomainError('daily_cap', `You have used all ${cap.limit} interviews for today.`, { resetsAt: cap.resetsAt });
    }
    const length: InterviewLength = opts.length === 'standard' ? 'standard' : 'short';
    const role = (opts.targetRole ?? '').trim().slice(0, 120) || null;
    const now = this.now();
    const interview: Interview = {
      id: this.deps.ids.next(), ownerId: account.id, targetRole: role, length, status: 'in_progress',
      startedAt: now, endedAt: null, lastActivityAt: now, deletedByUser: false, failureReason: null,
      strategies: {
        interviewer: this.deps.interviewer.id, llm: this.deps.interviewer.id, stt: this.stt ? `${this.stt.provider}/${this.stt.model}` : 'none',
        analyzer: this.deps.analyzer.id,
      },
    };
    await this.repo.saveInterview(interview);
    const turn = await this.askNext(interview, [], account);
    if (!turn) throw new DomainError('ai_unavailable', 'The interviewer could not open the interview.');
    return { interview: (await this.repo.getInterview(interview.id))!, turn };
  }

  /** Records an answer and returns the interviewer's next turn (null when the interview is over). */
  async answer(account: Account, interviewId: string, input: AnswerInput): Promise<AnswerResult> {
    const interview = await this.ownInterview(account, interviewId);
    if (interview.status !== 'in_progress') throw new DomainError('conflict', 'This interview has already ended.', { status: interview.status });
    const turns = await this.repo.listTurns(interviewId);
    const turn = turns[turns.length - 1];
    if (!turn || turn.id !== input.turnId) throw new DomainError('conflict', 'That question is no longer the current one.');
    if (turn.answer) throw new DomainError('conflict', 'That question was already answered.');

    let transcript = '';
    let words: Word[] = [];
    let audioKey: string | null = null;
    let durationMs: number | null = input.recordingMs ?? null;
    if (input.audio) {
      if (!this.stt) throw new DomainError('invalid', 'Voice answers are not enabled on this server.');
      const ext = input.audio.mime.includes('mp4') ? 'm4a' : input.audio.mime.includes('ogg') ? 'ogg' : input.audio.mime.includes('wav') ? 'wav' : 'webm';
      audioKey = `audio/${interviewId}/${turn.id}-${Date.now()}.${ext}`;
      await this.deps.blobs.put(audioKey, input.audio.bytes, input.audio.mime);
      const stt = this.stt;
      let result;
      try {
        result = await retryOnce(
          async () => { simulateFailure(account, 'transcription'); return withTimeout(stt.transcribe(input.audio!, { step: 'transcription', interviewId, promptVersion: null }), this.config.aiTimeoutMs, 'Transcription'); },
          (e) => this.deps.onRetry?.('transcription', e),
        );
      } catch (e) {
        await this.fail(interview, `Transcription failed: ${errorMessage(e)}`);
        throw new DomainError('ai_unavailable', 'We could not transcribe your answer, even after retrying. The interview was saved as failed with what was captured, and it does not count toward your daily limit.');
      }
      transcript = result.transcript.trim();
      words = result.words;
      durationMs = durationMs ?? result.durationMs;
      if (!transcript) {
        await this.event(account, interviewId, { type: 'empty_transcript', turnId: turn.id, data: { audioKey } }, true);
        throw new DomainError('empty_transcript', "We didn't catch anything in that answer. Please check your microphone and answer again.");
      }
    } else if (input.text?.trim()) {
      transcript = input.text.trim().slice(0, 20_000);
    } else {
      throw new DomainError('empty_transcript', 'The answer was empty. Please answer again.');
    }

    const timing = timingFromWords(words, durationMs);
    const answered: Turn = {
      ...turn,
      answer: {
        transcript, words, audioKey, audioMime: input.audio?.mime ?? null,
        timeToStartMs: timing.timeToStartMs, answerLengthMs: timing.answerLengthMs,
        durationMs, submittedAt: this.now(), timedOut: !!input.timedOut,
      },
    };
    await this.repo.saveTurn(answered);
    await this.touch(interview);
    const all = [...turns.slice(0, -1), answered];
    const next = await this.askNext(interview, all, account);
    return { interview: (await this.repo.getInterview(interviewId))!, answered, next };
  }

  /** End by the user. Ended before the plan ran out → "ended early". */
  async end(account: Account, interviewId: string): Promise<Interview> {
    const interview = await this.ownInterview(account, interviewId);
    if (interview.status !== 'in_progress') return interview;
    const updated: Interview = { ...interview, status: 'ended_early', endedAt: this.now(), lastActivityAt: this.now() };
    await this.repo.saveInterview(updated);
    return updated;
  }

  private async askNext(interview: Interview, turns: Turn[], account?: Account): Promise<Turn | null> {
    const ctx = { interview, turns, mainQuestions: account?.dev?.mainQuestions ?? MAIN_QUESTIONS[interview.length] };
    let next;
    try {
      next = await retryOnce(
        async () => { simulateFailure(account, 'interviewer'); return withTimeout(this.deps.interviewer.next(ctx), this.config.aiTimeoutMs, 'The interviewer'); },
        (e) => this.deps.onRetry?.('interviewer', e),
      );
    } catch (e) {
      await this.fail(interview, `Interviewer failed: ${errorMessage(e)}`);
      throw new DomainError('ai_unavailable', 'The AI interviewer is not responding, even after retrying. Your answers so far are saved; the interview was marked as failed and does not count toward your daily limit.');
    }
    if (next.kind === 'end') {
      await this.repo.saveInterview({ ...interview, status: 'completed', endedAt: this.now(), lastActivityAt: this.now() });
      return null;
    }
    const last = turns[turns.length - 1];
    const turn: Turn = {
      id: this.deps.ids.next(), interviewId: interview.id, index: turns.length, kind: next.kind,
      mainIndex: !last ? 0 : next.kind === 'question' ? last.mainIndex + 1 : last.mainIndex,
      prompt: next.text, askedAt: this.now(), answer: null,
    };
    await this.repo.saveTurn(turn);
    return turn;
  }

  private async fail(interview: Interview, reason: string): Promise<void> {
    const current = (await this.repo.getInterview(interview.id)) ?? interview;
    await this.repo.saveInterview({ ...current, status: 'failed', failureReason: reason, endedAt: this.now(), lastActivityAt: this.now() });
  }

  private async touch(interview: Interview): Promise<void> {
    const current = (await this.repo.getInterview(interview.id)) ?? interview;
    await this.repo.saveInterview({ ...current, lastActivityAt: this.now() });
  }

  /** A tab closed mid-interview leaves it in progress; after a while it is "ended early". */
  private async settle(i: Interview): Promise<Interview> {
    if (i.status !== 'in_progress') return i;
    if (this.deps.clock.now().getTime() - Date.parse(i.lastActivityAt) < this.config.staleAfterMs) return i;
    const settled: Interview = { ...i, status: 'ended_early', endedAt: i.lastActivityAt };
    await this.repo.saveInterview(settled);
    return settled;
  }

  /** Records a client timeline event (question spoken, warning shown, …). */
  async event(account: Account, interviewId: string, e: { type: string; turnId?: string | null; data?: Record<string, unknown> }, internal = false): Promise<void> {
    await this.visibleInterview(account, interviewId);
    if (!internal && !EVENT_TYPES.has(e.type)) throw new DomainError('invalid', `Unknown event type "${e.type}".`);
    const data = e.data ?? {};
    if (JSON.stringify(data).length > 4000) throw new DomainError('invalid', 'Event data too large.');
    const ev: TraceEvent = { id: this.deps.ids.next(), interviewId, at: this.now(), type: e.type, turnId: e.turnId ?? null, data };
    await this.repo.saveEvent(ev);
  }

  // ---- Access ----------------------------------------------------------------

  /** Owner (not deleted) or staff. Anyone else gets "not found", never a hint. */
  private async visibleInterview(account: Account, id: string): Promise<Interview> {
    const i = await this.repo.getInterview(id);
    if (!i) throw new DomainError('not_found', 'Interview not found.');
    if (isStaff(account)) return this.settle(i);
    if (i.ownerId !== account.id || i.deletedByUser) throw new DomainError('not_found', 'Interview not found.');
    return this.settle(i);
  }

  /** Only the owner may act in an interview. */
  private async ownInterview(account: Account, id: string): Promise<Interview> {
    const i = await this.repo.getInterview(id);
    if (!i || i.ownerId !== account.id || i.deletedByUser) throw new DomainError('not_found', 'Interview not found.');
    return this.settle(i);
  }

  async history(account: Account): Promise<Interview[]> {
    const list = await this.repo.listInterviews({ ownerId: account.id, includeDeleted: false });
    return Promise.all(list.map((i) => this.settle(i)));
  }

  async view(account: Account, id: string): Promise<InterviewView> {
    const interview = await this.visibleInterview(account, id);
    const [turns, reports, grades] = await Promise.all([this.repo.listTurns(id), this.repo.listReports(id), this.repo.listGrades(id)]);
    const report = latestReport(reports);
    const rating = report ? grades.find((g) => g.metric === 'usefulness' && g.target.kind === 'report' && g.reportId === report.id && g.author === interview.ownerId) ?? null : null;
    return { interview, turns, report, rating };
  }

  async audio(account: Account, interviewId: string, turnId: string): Promise<{ bytes: Uint8Array; mime: string }> {
    await this.visibleInterview(account, interviewId);
    const turn = (await this.repo.listTurns(interviewId)).find((t) => t.id === turnId);
    if (!turn?.answer?.audioKey) throw new DomainError('not_found', 'No recording for that answer.');
    const blob = await this.deps.blobs.get(turn.answer.audioKey);
    if (!blob) throw new DomainError('not_found', 'The recording is missing from storage.');
    return blob;
  }

  /** Hides from the user's History; nothing is erased (H3). */
  async delete(account: Account, id: string): Promise<void> {
    const i = await this.ownInterview(account, id);
    const settled = i.status === 'in_progress' ? { ...i, status: 'ended_early' as const, endedAt: this.now() } : i;
    await this.repo.saveInterview({ ...settled, deletedByUser: true });
  }

  // ---- Reports ---------------------------------------------------------------

  /** Returns the current report, producing one if there is none (or `force`). */
  async report(account: Account, id: string, opts: { force?: boolean } = {}): Promise<Report> {
    const interview = await this.visibleInterview(account, id);
    if (interview.status === 'in_progress') throw new DomainError('conflict', 'The interview is still in progress.');
    const existing = latestReport(await this.repo.listReports(id));
    if (existing && existing.status === 'ready' && !opts.force) return existing;
    return this.produceReport(interview, this.deps.analyzer, account);
  }

  private async produceReport(interview: Interview, analyzer: AnalyzerStrategy, account?: Account): Promise<Report> {
    const turns = (await this.repo.listTurns(interview.id)).filter((t) => t.answer);
    const base = { id: this.deps.ids.next(), interviewId: interview.id, createdAt: this.now(), analyzer: analyzer.id };
    if (turns.length === 0) {
      throw new DomainError('conflict', 'No answers were recorded in this interview, so there is nothing to report on.');
    }
    try {
      const draft = await retryOnce(
        async () => { simulateFailure(account, 'report'); return withTimeout(analyzer.analyze({ interview, turns }), this.config.reportTimeoutMs, 'The report'); },
        (e) => this.deps.onRetry?.('report', e),
      );
      const report: Report = { ...base, status: 'ready', promptVersion: draft.promptVersion, model: draft.model, answers: draft.answers, fixes: draft.fixes, error: null };
      await this.repo.saveReport(report);
      await this.saveReportGrades(report, draft.quality ?? {}, analyzer.id);
      return report;
    } catch (e) {
      const report: Report = { ...base, status: 'failed', promptVersion: analyzer.promptVersion, model: null, answers: [], fixes: [], error: errorMessage(e) };
      await this.repo.saveReport(report);
      return report;
    }
  }

  /** Turns a report into grades on the parts it judged: turns, spans, notes. */
  private async saveReportGrades(report: Report, quality: Record<string, number>, analyzerId: string): Promise<void> {
    const g = (target: GradeTarget, source: Grade['source'], metric: string, score: number | null, label: string | null = null, comment: string | null = null): Grade => ({
      id: this.deps.ids.next(), interviewId: report.interviewId, target, source, author: source === 'ai' ? report.model ?? analyzerId : analyzerId,
      metric, score, label, comment, reportId: report.id, createdAt: report.createdAt,
    });
    const grades: Grade[] = [];
    for (const a of report.answers) {
      const m = a.measures;
      const turn = { kind: 'turn' as const, turnId: a.turnId };
      grades.push(
        g(turn, 'rule', 'filler_count', m.fillerCount, m.flags.fillers ? 'flagged' : 'ok'),
        g(turn, 'rule', 'answer_length_ms', m.answerLengthMs, m.flags.tooShort ? 'too_short' : m.flags.tooLong ? 'too_long' : 'ok'),
        g(turn, 'rule', 'time_to_start_ms', m.timeToStartMs, m.flags.slowStart ? 'flagged' : 'ok'),
        g(turn, 'ai', 'rambling', m.rambling.flagged ? 1 : 0, m.rambling.flagged ? 'flagged' : 'ok', m.rambling.reason),
      );
      for (const f of m.fillers) grades.push(g({ kind: 'span', turnId: a.turnId, startMs: f.startMs, endMs: f.endMs, text: f.phrase }, 'rule', 'filler', 1, f.phrase));
      if (m.rambling.flagged && m.rambling.quote) grades.push(g({ kind: 'span', turnId: a.turnId, startMs: null, endMs: null, text: m.rambling.quote }, 'ai', 'rambling', 1, 'rambling', m.rambling.reason));
      if (quality[a.turnId] !== undefined) grades.push(g(turn, 'ai', 'quality', quality[a.turnId]!, null, a.note));
    }
    await Promise.all(grades.map((x) => this.repo.saveGrade(x)));
  }

  /** F5: the user's 1–5 usefulness rating of the report, replacing any earlier one. */
  async rate(account: Account, id: string, input: { score: number; comment?: string | null }): Promise<Grade> {
    const interview = await this.ownInterview(account, id);
    const report = latestReport(await this.repo.listReports(id));
    if (!report || report.status !== 'ready') throw new DomainError('conflict', 'There is no report to rate yet.');
    const score = Math.round(input.score);
    if (!(score >= 1 && score <= 5)) throw new DomainError('invalid', 'Rating must be from 1 to 5.');
    const grade: Grade = {
      id: `rating:${report.id}:${account.id}`, interviewId: interview.id, target: { kind: 'report', reportId: report.id },
      source: 'user', author: account.id, metric: 'usefulness', score, label: null,
      comment: input.comment?.trim().slice(0, 2000) || null, reportId: report.id, createdAt: this.now(),
    };
    await this.repo.saveGrade(grade);
    return grade;
  }

  /** Team grading of any part of an interview: the raw material for evals. */
  async grade(account: Account, id: string, input: { target: GradeTarget; metric: string; score?: number | null; label?: string | null; comment?: string | null }): Promise<Grade> {
    this.requireStaff(account);
    await this.visibleInterview(account, id);
    if (!/^[a-z][a-z0-9_]{0,40}$/.test(input.metric)) throw new DomainError('invalid', 'Metric must be a short snake_case name.');
    const grade: Grade = {
      id: this.deps.ids.next(), interviewId: id, target: input.target, source: 'team', author: account.id, metric: input.metric,
      score: input.score ?? null, label: input.label ?? null, comment: input.comment ?? null,
      reportId: 'reportId' in input.target ? input.target.reportId : null, createdAt: this.now(),
    };
    await this.repo.saveGrade(grade);
    return grade;
  }

  // ---- Team view ---------------------------------------------------------------

  private requireStaff(account: Account): void {
    if (!isStaff(account)) throw new DomainError('forbidden', 'Team view is for team and instructor accounts only.');
  }

  async teamList(account: Account): Promise<TeamRow[]> {
    this.requireStaff(account);
    const [interviews, accounts, costs] = await Promise.all([
      this.repo.listInterviews({ includeDeleted: true }), this.repo.listAccounts(), this.repo.aiCostByInterview(),
    ]);
    const owners = new Map(accounts.map((a) => [a.id, a]));
    return Promise.all(interviews.map(async (i) => {
      const settled = await this.settle(i);
      const grades = await this.repo.listGrades(i.id);
      const rating = grades.filter((g) => g.metric === 'usefulness' && g.source === 'user').sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
      const o = owners.get(i.ownerId);
      return { interview: settled, owner: { id: i.ownerId, email: o?.email ?? '?', name: o?.name ?? '?' }, rating: rating?.score ?? null, costUsd: costs.get(i.id) ?? 0 };
    }));
  }

  async teamSummary(account: Account): Promise<TeamSummary> {
    const rows = await this.teamList(account);
    const rated = rows.filter((r) => r.rating !== null);
    const avg = (xs: number[]) => (xs.length ? Math.round((xs.reduce((a, b) => a + b, 0) / xs.length) * 100) / 100 : null);
    return {
      started: rows.length,
      completed: rows.filter((r) => r.interview.status === 'completed').length,
      failed: rows.filter((r) => r.interview.status === 'failed').length,
      endedEarly: rows.filter((r) => r.interview.status === 'ended_early').length,
      averageRating: avg(rated.map((r) => r.rating!)),
      averageCostUsd: avg(rows.map((r) => r.costUsd)),
    };
  }

  /** The full trace of one interview: everything needed to evaluate or replay it. */
  async trace(account: Account, id: string): Promise<Trace> {
    this.requireStaff(account);
    return this.traceOf(id);
  }

  private async traceOf(id: string): Promise<Trace> {
    const interview = await this.repo.getInterview(id);
    if (!interview) throw new DomainError('not_found', 'Interview not found.');
    const [owner, turns, reports, grades, aiCalls, events] = await Promise.all([
      this.repo.getAccount(interview.ownerId), this.repo.listTurns(id), this.repo.listReports(id),
      this.repo.listGrades(id), this.repo.listAiCalls(id), this.repo.listEvents(id),
    ]);
    return {
      interview: await this.settle(interview),
      owner: { id: interview.ownerId, email: owner?.email ?? '?', name: owner?.name ?? '?' },
      turns, reports, grades, aiCalls, events,
    };
  }

  /** T2: every interview as JSON Lines, one trace per line, audio as references only. */
  async exportJsonl(account: Account): Promise<string> {
    this.requireStaff(account);
    const interviews = await this.repo.listInterviews({ includeDeleted: true });
    const lines: string[] = [];
    for (const i of interviews) lines.push(JSON.stringify(await this.traceOf(i.id)));
    return lines.join('\n') + (lines.length ? '\n' : '');
  }

  /**
   * D2: rerun an analyzer over a saved interview. With `save`, the new report
   * is stored next to the old one (the newest is shown); otherwise it is only
   * returned, for side-by-side comparison.
   */
  async replay(account: Account, id: string, analyzer: AnalyzerStrategy, opts: { save?: boolean } = {}): Promise<{ before: Report | null; after: Report }> {
    this.requireStaff(account);
    const interview = await this.repo.getInterview(id);
    if (!interview) throw new DomainError('not_found', 'Interview not found.');
    const before = latestReport(await this.repo.listReports(id));
    if (opts.save) return { before, after: await this.produceReport(interview, analyzer) };
    const turns = (await this.repo.listTurns(id)).filter((t) => t.answer);
    const draft = await analyzer.analyze({ interview, turns });
    return {
      before,
      after: { id: 'replay', interviewId: id, createdAt: this.now(), status: 'ready', analyzer: analyzer.id, error: null, ...draft },
    };
  }
}

export function latestReport(reports: Report[]): Report | null {
  return [...reports].sort((a, b) => b.createdAt.localeCompare(a.createdAt) || (a.status === 'ready' ? -1 : 1))[0] ?? null;
}
