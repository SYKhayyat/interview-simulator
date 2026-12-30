// The application layer: every use case in the spec, as plain async methods.
// HTTP, CLI and MCP adapters call these and add nothing but transport.
import { isStaff, isUnlimited } from './access.ts';
import { backgroundSink, loggedLlm, loggedStt, retry, withTimeout, type BackgroundSink } from './decorators.ts';
import { DomainError, errorMessage } from './errors.ts';
import { Sharing } from './sharing.ts';
import { Evals, reportTimeout, type BuildInfo } from './evals.ts';
import { latestReport } from './latest.ts';
import { aggregate } from './aggregate.ts';
import { cleanCompetencies, cleanRoleTitle, MAX_POSTING_CHARS, MIN_POSTING_CHARS } from './competencies.ts';
import { blockedLink, postingFromHtml, postingLink } from './posting-link.ts';
import { attemptMeasures, compareAttempts, type DrillComparison } from './drill.ts';
import { INTERVIEW_FORMATS } from './formats.ts';
import { timingFromWords } from './measures.ts';
import { parseLostAudio } from './lost-audio.ts';
import { parsePitchTrack, prosodyOf } from './prosody.ts';
import {
  cleanComment, DISAGREEMENT_METRIC, parseTalkBackKind, parseTalkBackTarget, REPLY_METRIC, REPLIES_PER_REPORT, selfScore,
  SELF_SCORE_METRIC, talkBackKey, type ReplyStrategy, type TalkBackTarget,
} from './talk-back.ts';
import { MAX_FOLLOW_UPS, planNext, STOCK_REPLY } from './interviewers.ts';
import { extraKinds, fitKinds, isThemedType, KINDS_FROM, nextTurnPlan, planInterview, roomForKinds, turnType } from './question-plan.ts';
import type {
  AnalyzerStrategy, AudioInput, BlobStore, Clock, CompetencyExtraction, CompetencyExtractor, PageFetcher, DeciderStrategy, IdGenerator, InterviewerStrategy, JudgeStrategy, ReportDraft, Repository,
  RolePolicy, SttStrategy, VocabularyStrategy,
} from './ports.ts';
import { summarizeTeam, type TeamRow, type TeamSummary } from './team.ts';
import { verdictBand } from './verdict.ts';
import { goalMark, goalResult } from './goal.ts';
import { HINT_QUESTIONS, hintFor } from './decide.ts';
import { dayBounds } from './time.ts';
import {
  DEFAULT_QUESTIONS, INTERVIEW_MODES, isRoleLevel, MAIN_QUESTIONS, MAX_QUESTIONS, QUESTION_THEMES, QUESTION_TYPES,
  type Account, type AnswerFeedback, type Checkpoint, type Grade, type GradeTarget, type HistorySummary, type Interview, type InterviewFormat, type InterviewLength, type InterviewMode,
  type Hint, type QuestionMix, type QuestionTheme, type RoleLevel, type Report, type ThemePoint, type ThemeTrend, type TrendPoint, type PitchTrack, type Trace, type TraceEvent, type Turn, type Word,
} from './types.ts';

export type { TeamRow, TeamSummary } from './team.ts';

export interface SimulatorConfig {
  /** Main questions per person per cap day; follow-ups are free. */
  dailyQuestions: number;
  /** Time zone that defines a "calendar day" for the cap. */
  capTimeZone: string;
  /** In-progress interviews idle this long are shown as ended early. */
  staleAfterMs: number;
  aiTimeoutMs: number;
  reportTimeoutMs: number;
  maxAnswerMs: number;
  /** Analyzer runs (report generations) one account may start per cap day. */
  reportsPerDay: number;
  /** Mid-interview check-ins one account may ask for per cap day; each is one analyzer run. */
  checkpointsPerDay: number;
  /** Rough cap on AI spend one account may use per cap day, in USD (idea 25). */
  dailyCostUsd: number;
  /** Client timeline events stored per interview. */
  eventsPerInterview: number;
}

export const DEFAULT_CONFIG: SimulatorConfig = {
  dailyQuestions: 10,
  capTimeZone: 'America/New_York',
  staleAfterMs: 15 * 60_000,
  aiTimeoutMs: 20_000,
  reportTimeoutMs: 50_000,
  // A hard stop at ten minutes: it ends a forgotten recording and bounds its
    // cost and upload size. How long an answer should be is judged per question.
    maxAnswerMs: 10 * 60_000,
  reportsPerDay: 20,
  // Each check-in is a whole analyzer run over the answers so far, so it is
  // priced in the same currency as a report. Low on purpose: it is a look at
  // progress, not a way to score every answer as you give it.
  checkpointsPerDay: 10,
  dailyCostUsd: 2,
  eventsPerInterview: 1000,
};

export interface SimulatorDeps {
  repo: Repository;
  blobs: BlobStore;
  clock: Clock;
  ids: IdGenerator;
  roles: RolePolicy;
  interviewer: InterviewerStrategy;
  analyzer: AnalyzerStrategy;
  /**
   * Reads the answer just given, between two questions, and returns codes. Absent:
   * no between-answer hint at all. A failure here never costs an answer.
   */
  decider?: DeciderStrategy | null;
  /** Optional: only needed for voice answers. */
  stt?: SttStrategy;
  /** Absent: the transcriber gets no word list. */
  vocabulary?: VocabularyStrategy;
  /** Absent: nothing reads a job posting, and the interview starts without one. */
  extractor?: CompetencyExtractor;
  /** Opens a pasted link to a posting. Absent: a link is refused, and the text must be pasted. */
  pageFetcher?: PageFetcher;
  config?: Partial<SimulatorConfig>;
  /** Called on each retry; handy for metrics. */
  onRetry?: (step: string, error: unknown) => void;
  /**
   * Where AI call logs go. Pass the sink the LLMs were wrapped with so one
   * `drain()` covers every log write; defaults to one writing to `repo`.
   */
  aiSink?: BackgroundSink;
  /** The deployed code's commit, stamped on every interview and eval run. */
  build?: BuildInfo;
  /** Analyzers an eval rerun can pick; the transcript one defaults to `analyzer`. */
  evalAnalyzers?: { transcript?: AnalyzerStrategy; audio?: AnalyzerStrategy };
  /** Grades reports on the eval screen. */
  judge?: JudgeStrategy;
  /** Writes the short reply to a user's objection (talk-back). Absent: objections are stored without one. */
  replier?: ReplyStrategy;
}

/** All counts are main questions. */
export interface CapStatus {
  exempt: boolean;
  limit: number;
  used: number;
  /** Not asked yet, but kept for an interview still in progress. */
  held: number;
  remaining: number;
  resetsAt: string;
}

/** How long a pasted link may take to open. */
const PAGE_TIMEOUT_MS = 10_000;

/** Job postings read per account per day: each one is a paid call. */
const POSTINGS_PER_DAY = 20;

/** What the transcriber should expect: the role, and the words of a pasted posting, which the candidate is likely to say. */
function vocabularyRole(i: Interview): string | null {
  const role = i.targetRole?.trim() || null;
  if (!i.competencies?.length) return role;
  const list = i.competencies.join(', ');
  return role ? `${role}. What the job posting asks for: ${list}` : list;
}

export interface StartOptions {
  targetRole?: string | null;
  /** How senior the role is, chosen at setup. Anything that is not one of ROLE_LEVELS reads as "not said". */
  level?: unknown;
  /** Skills the setup screen read from a job posting; cleaned again here, never trusted. */
  competencies?: unknown;
  /** The role the posting named, used when none was typed. */
  roleTitle?: unknown;
  /** Default: practice. A one-way interview is always practice: its own rules come from the format. */
  mode?: InterviewMode;
  /** Default: standard. */
  format?: InterviewFormat;
  /** Main questions, 1 to 10. Default: 3. */
  questions?: number;
  /** Older way to say 3 (short) or 5 (standard) questions; `questions` wins. */
  length?: InterviewLength;
  /**
   * Ask one earlier question again: a practice interview of one question, the
   * source's wording word for word, with no follow-ups. A follow-up drills its
   * main question. Everything else is worked out here, not by the caller.
   */
  drillOf?: { interviewId: string; turnId: string } | null;
  /** Kinds of questions to ask, with 3 or more questions (ignored below that). Behavioral is always in. Default: the mode's own. */
  mix?: QuestionMix | null;
}

export interface AnswerInput {
  turnId: string;
  /** Voice answer. */
  audio?: AudioInput;
  /** Typed answer (agents, CLI, tests). The web UI never sends one. */
  text?: string;
  /** Length of the recording, from question end to Done answering. */
  recordingMs?: number | null;
  /** True when a time limit ended the turn. */
  timedOut?: boolean;
  /** False when the person turned off the line of coaching between answers: none is worked out. */
  hints?: boolean;
  /** The recording's pitch track (checked here), when the client could work it out before sending. */
  pitch?: unknown;
  /** Where the microphone sent nothing (checked here), when the client could tell. */
  lostAudio?: unknown;
  /**
   * True when this answer is sent on the way to ending the interview early:
   * what was said is kept, no next question is written, and the interview
   * finishes as ended early (idea 5).
   */
  ending?: boolean;
}

export interface AnswerResult {
  interview: Interview;
  answered: Turn;
  next: Turn | null;
  /** One line about the answer just given, for the gap before the next question. Practice only. */
  hint?: Hint | null;
}

export interface InterviewView {
  interview: Interview;
  turns: Turn[];
  report: Report | null;
  rating: Grade | null;
  /** The user's self-ratings and disagreements, and the replies to them (talk-back). */
  feedback: Grade[];
}

export interface TalkBackResult {
  /** The disagreement or question they filed. Always saved, even when no reply follows. */
  grade: Grade;
  /** The coach's short answer, or null. */
  reply: Grade | null;
  /** Why there is no reply: this report's cap, today's budget, or the model failed. */
  replyFailed: 'cap' | 'budget' | 'model' | null;
}

/** The kinds asked for, checked and in asking order. Null = the app picks, or too few questions to choose. */
function checkedMix(mix: unknown, questions: number, format: InterviewFormat): QuestionMix | null {
  if (mix === undefined || mix === null) return null;
  if (!Array.isArray(mix) || mix.some((k) => !QUESTION_TYPES.includes(k))) {
    throw new DomainError('invalid', `The kinds of questions must be a list from: ${QUESTION_TYPES.join(', ')}.`);
  }
  if (format === 'one_way' && mix.includes('closing')) {
    throw new DomainError('invalid', 'A one-way interview has nobody to answer questions at the end, so "closing" can\'t be one of its kinds.');
  }
  if (questions < KINDS_FROM) return null;
  if (extraKinds(mix).length > roomForKinds(questions)) {
    throw new DomainError('invalid', `There can't be more kinds than questions: ${questions} questions have room for ${roomForKinds(questions)} kinds besides behavioral.`);
  }
  return fitKinds(mix, questions);
}

/** Dev mode "make this step fail": thrown inside the retry so the real failure path runs. */
function simulateFailure(account: Account | undefined, step: 'interviewer' | 'transcription' | 'report'): void {
  if (account?.dev?.fail === step) throw new Error(`Simulated ${step} outage (dev mode)`);
}

/** The word list is made in the background; past this it is given up, and transcribing goes without it. */
const VOCABULARY_TIMEOUT_MS = 6000;
/** The candidate is waiting in silence for the interviewer's answer to their question. */
const REPLY_TIMEOUT_MS = 8000;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** The user's own grades of this feature (talk-back), which a report screen shows beside ours. */
const isTalkBack = (g: Grade): boolean =>
  (g.source === 'user' && (g.metric === SELF_SCORE_METRIC || g.metric === DISAGREEMENT_METRIC)) || (g.source === 'ai' && g.metric === REPLY_METRIC);

const EVENT_TYPES = new Set([
  'question_shown', 'question_spoken', 'recording_started', 'speech_detected', 'warning_shown', 'answer_done',
  'answer_timeout', 'answer_paused', 'answer_resumed', 'answer_continuing', 'question_repeated', 'timer_hidden', 'timer_shown', 'transcript_hidden', 'transcript_shown', 'filler_spoken', 'audio_lost', 'mic_error', 'mic_lost', 'tts_error', 'upload_error', 'page_hidden', 'page_visible', 'client_error',
  'checkpoint_opened', 'checkpoint_closed', 'checkpoint_failed', 'checkpoint_goal', 'hint_given',
]);

/**
 * Completed once nothing owed is left: the candidate reached their turn to ask,
 * or the last main question and its first follow-up are answered. More
 * follow-ups and the closing turn are extras. Anything sooner ended early.
 */
function endStatus(interview: Interview, turns: Turn[]): 'completed' | 'ended_early' {
  if (turns[turns.length - 1]?.kind === 'closing') return 'completed';
  const answered = turns.filter((t) => t.answer);
  const last = answered[answered.length - 1];
  if (!last || last.mainIndex < interview.questions - 1) return 'ended_early';
  const left = planNext({ interview, turns: answered, mainQuestions: interview.questions }).ask;
  return left === 'follow_up' ? 'ended_early' : 'completed';
}

export class Simulator {
  readonly config: SimulatorConfig;
  private readonly repo: Repository;
  private readonly stt?: SttStrategy;

  constructor(private readonly deps: SimulatorDeps) {
    this.config = { ...DEFAULT_CONFIG, ...deps.config };
    this.repo = deps.repo;
    this.aiSink = deps.aiSink ?? backgroundSink(async (c) => {
      await this.repo.saveAiCall({ ...c, id: this.deps.ids.next(), createdAt: this.now() });
    });
    // Every transcription is logged; LLM logging is applied where the LLM is built.
    this.stt = deps.stt ? loggedStt(deps.stt, this.aiSink) : undefined;
    this.build = deps.build ?? { commit: null, dirty: false };
    this.sharing = new Sharing({ repo: this.repo, clock: deps.clock, ids: deps.ids, blobs: deps.blobs });
    this.evals = new Evals({
      repo: this.repo, blobs: deps.blobs, clock: deps.clock, ids: deps.ids, roles: deps.roles, stt: this.stt,
      analyzers: { transcript: deps.evalAnalyzers?.transcript ?? deps.analyzer, audio: deps.evalAnalyzers?.audio },
      judge: deps.judge, build: this.build,
      aiTimeoutMs: this.config.aiTimeoutMs, reportTimeoutMs: this.config.reportTimeoutMs,
      settle: (i) => this.settle(i), limit: (k, n, what) => this.limit(null, k, n, what),
    });
  }

  readonly build: BuildInfo;
  /** The eval screen (admins only). */
  readonly evals: Evals;
  /** Read-only links to a report. */
  readonly sharing: Sharing;

  /** Sink for AI call logs; also used to wrap LLMs before they are given to strategies. */
  readonly aiSink: BackgroundSink;

  /** Background work in flight (see `background`), waited for by `drain`. */
  private readonly pending = new Set<Promise<unknown>>();

  /** Waits for AI call log writes and background work still in flight. Call before the runtime may stop. */
  async drain(): Promise<void> {
    // Background work first: it makes AI calls of its own, whose logs are only then in the sink.
    while (this.pending.size) await Promise.all([...this.pending]);
    await this.aiSink.drain();
  }

  /**
   * Work nothing waits for that must still finish before the runtime may stop
   * (a Worker passes this to `ctx.waitUntil`). Failures are not the caller's.
   */
  background(p: Promise<unknown>): void {
    const tracked: Promise<unknown> = p.catch(() => {}).finally(() => this.pending.delete(tracked));
    this.pending.add(tracked);
  }

  /** Wraps an LLM so its calls go to this simulator's AI call log. */
  static withLogging = loggedLlm;

  private now(): string {
    return this.deps.clock.now().toISOString();
  }

  // ---- Accounts ------------------------------------------------------------

  /** Called after the identity provider vouches for the user. */
  /** Whether an email is on the admin list (ADMIN_EMAILS). Admins see the eval screen. */
  isAdminEmail(email: string): boolean {
    return !!this.deps.roles.isAdmin?.(email);
  }

  async signIn(identity: { subject: string; email: string; name: string }, opts: { grader?: boolean } = {}): Promise<Account> {
    const grader = !!opts.grader;
    // The grader account is always an ordinary user, whatever email lists say.
    const role = grader ? 'user' : this.deps.roles.roleFor(identity.email);
    const existing = await this.repo.getAccountBySubject(identity.subject);
    const account: Account = existing
      ? { ...existing, email: identity.email, name: identity.name || existing.name, role, grader }
      : {
        id: this.deps.ids.next(), subject: identity.subject, email: identity.email, name: identity.name || identity.email,
        role, grader, createdAt: this.now(), noticeAcceptedAt: null,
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
    const { used, held } = await this.repo.questionsUsed(account.id, start.toISOString(), this.staleBefore());
    const limit = this.config.dailyQuestions;
    return { exempt: isUnlimited(account), limit, used, held, remaining: Math.max(0, limit - used - held), resetsAt: next.toISOString() };
  }

  // ---- Interview -------------------------------------------------------------

  async start(account: Account, opts: StartOptions): Promise<{ interview: Interview; turn: Turn }> {
    if (!account.noticeAcceptedAt) throw new DomainError('notice_required', 'Please read and accept the recording notice first.');
    // A drill's source is checked before anything is spent: its owner, and that the turn is its own.
    const drill = opts.drillOf ? await this.drillSource(account, opts.drillOf) : null;
    await this.checkBudget(account);
    const day = dayBounds(this.deps.clock.now(), this.config.capTimeZone);
    const exempt = isUnlimited(account);
    const format = opts.format ?? 'standard';
    if (!INTERVIEW_FORMATS.includes(format)) throw new DomainError('invalid', 'The format must be "standard" or "one_way".');
    // A drill is practice: the question is on screen, because it is the same question again.
    // So is a one-way interview, which shows the question and runs on its own clock:
    // nothing about it is by ear only.
    const mode: InterviewMode = drill || format === 'one_way' ? 'practice' : (opts.mode ?? 'practice');
    if (!INTERVIEW_MODES.includes(mode)) throw new DomainError('invalid', 'The mode must be "practice" or "interview".');
    const asked = drill ? 1 : (opts.questions ?? (opts.length && MAIN_QUESTIONS[opts.length]) ?? DEFAULT_QUESTIONS);
    if (!Number.isInteger(asked) || asked < 1 || asked > MAX_QUESTIONS) {
      throw new DomainError('invalid', `The number of questions must be from 1 to ${MAX_QUESTIONS}.`);
    }
    // One question, whatever the settings say: a drill repeats exactly one.
    const questions = drill ? 1 : (account.dev?.mainQuestions ?? asked);
    // The source's role is copied: the same question is about the same job.
    const role = drill ? drill.interview.targetRole : (((opts.targetRole ?? '').trim() || cleanRoleTitle(opts.roleTitle) || '').slice(0, 120) || null);
    // A level we do not know is dropped, never stored: it only changes how deep a question goes.
    const level: RoleLevel | null = drill ? (drill.interview.level ?? null) : (isRoleLevel(opts.level) ? opts.level : null);
    // A drill repeats one question, so it keeps only the skill that question aimed at.
    const aimed = drill ? planInterview(drill.interview, drill.interview.questions).mains[drill.turn.mainIndex]?.competency : null;
    const competencies = drill ? (aimed ? [aimed] : []) : cleanCompetencies(opts.competencies);
    const mix = drill ? null : checkedMix(opts.mix, questions, format);
    const now = this.now();
    const interview: Interview = {
      id: this.deps.ids.next(), ownerId: account.id, targetRole: role, level, mode, format, questions, mix,
      competencies: competencies.length ? competencies : null, status: 'in_progress',
      startedAt: now, endedAt: null, lastActivityAt: now, deletedByUser: false, failureReason: null,
      strategies: {
        interviewer: this.deps.interviewer.id, llm: this.deps.interviewer.id, stt: this.stt ? `${this.stt.provider}/${this.stt.model}` : 'none',
        analyzer: this.deps.analyzer.id, commit: this.build.commit, dirty: this.build.dirty,
      },
      drillInterviewId: drill?.originalInterviewId ?? null, drillTurnId: drill?.originalTurnId ?? null,
    };
    // The insert is the cap check (AUDIT 1.1): it counts and inserts in one statement.
    const cap = exempt ? null : { sinceIso: day.start.toISOString(), activeSinceIso: this.staleBefore(), limit: this.config.dailyQuestions };
    if (!(await this.repo.createInterview(interview, cap))) {
      // An abandoned interview holds all its questions until its end is stored: store that, then try once more.
      const freed = await this.endAbandoned(account.id);
      if (!freed || !(await this.repo.createInterview(interview, cap))) throw this.capError(await this.capStatus(account), questions);
    }
    // The word list is only needed by the transcriber, which cannot run before the
    // first question has been spoken and answered, so nothing waits for it: the
    // prompt it costs used to be added to the wait before the interviewer spoke.
    this.background(this.prepareVocabulary(interview));
    if (drill) {
      // The wording is copied, not asked: the same question word for word, with no call to the interviewer.
      const copied = await this.copyTurn(interview, drill.turn);
      if (!copied) throw new DomainError('conflict', 'That question could not be asked again.');
      return { interview: (await this.repo.getInterview(interview.id))!, turn: copied };
    }
    const turn = await this.askNext(interview, [], account);
    if (!turn) throw new DomainError('ai_unavailable', 'The interviewer could not open the interview.');
    return { interview: (await this.repo.getInterview(interview.id))!, turn };
  }

  /**
   * What a drill repeats: the source interview (the caller must own it) and its
   * main question — a follow-up drills the question it followed up. The pointers
   * stored on the new drill are the original's, so a drill of a drill joins the
   * same list of attempts.
   */
  private async drillSource(account: Account, of: { interviewId: string; turnId: string }): Promise<{
    interview: Interview; turn: Turn; originalInterviewId: string; originalTurnId: string;
  }> {
    const source = await this.ownInterview(account, String(of.interviewId));
    const turns = await this.repo.listTurns(source.id);
    const turn = turns.find((t) => t.id === of.turnId);
    if (!turn) throw new DomainError('not_found', 'That question is not part of the interview it names.');
    if (turn.kind === 'closing') throw new DomainError('invalid', 'That was your turn to ask, so there is no question to answer again.');
    const main = turn.kind === 'question' ? turn : (turns.find((t) => t.kind === 'question' && t.mainIndex === turn.mainIndex) ?? turn);
    return {
      interview: source, turn: main,
      originalInterviewId: source.drillInterviewId ?? source.id, originalTurnId: source.drillTurnId ?? main.id,
    };
  }

  /** The drill's one question as its only turn: stored, so nothing ever asks the model for it. */
  private async copyTurn(interview: Interview, source: Turn): Promise<Turn | null> {
    const turn: Turn = {
      id: this.deps.ids.next(), interviewId: interview.id, index: 0, kind: 'question', mainIndex: 0,
      prompt: source.prompt, type: source.type, theme: source.theme, askedAt: this.now(), answer: null,
    };
    return (await this.repo.addTurn(turn)) ? turn : null;
  }

  private staleBefore(): string {
    return new Date(this.deps.clock.now().getTime() - this.config.staleAfterMs).toISOString();
  }

  /** Every interview matching the filter, paged so nothing past the first page is lost (AUDIT-REFRESH §1). */
  private async allInterviews(includeDeleted: boolean): Promise<Interview[]> {
    const page = 500;
    const out: Interview[] = [];
    for (let offset = 0; ; offset += page) {
      const rows = await this.repo.listInterviews({ includeDeleted, limit: page, offset });
      out.push(...rows);
      if (rows.length < page) return out;
    }
  }

  /** Stores the end of the account's idle interviews. True if there were any. */
  private async endAbandoned(ownerId: string): Promise<boolean> {
    const open = (await this.repo.listInterviews({ ownerId, includeDeleted: true })).filter((i) => i.status === 'in_progress' && this.settle(i) !== i);
    await Promise.all(open.map((i) => this.persistSettled(i)));
    return open.length > 0;
  }

  private capError(cap: CapStatus, wanted: number): DomainError {
    const left = cap.remaining === 0 ? `You have no questions left today (the limit is ${cap.limit} a day)`
      : `You asked for ${wanted} questions and have ${cap.remaining} left today (the limit is ${cap.limit} a day)`;
    const held = cap.held > 0 ? ` ${cap.held} more ${cap.held === 1 ? 'is' : 'are'} being kept for an interview you have not finished: end it to get ${cap.held === 1 ? 'it' : 'them'} back.` : '';
    return new DomainError('daily_cap', `${left}.${held}`, { resetsAt: cap.resetsAt, remaining: cap.remaining, held: cap.held });
  }

  /** Works out the words this role is likely to use. A failure only means transcribing without them. */
  private async prepareVocabulary(interview: Interview): Promise<void> {
    const { vocabulary } = this.deps;
    const role = vocabularyRole(interview);
    if (!vocabulary || !role || !this.stt) return;
    try {
      const keyterms = await withTimeout(
        (signal) => vocabulary.terms(role, { interviewId: interview.id }, signal),
        Math.min(VOCABULARY_TIMEOUT_MS, this.config.aiTimeoutMs), 'Vocabulary',
      );
      if (keyterms.length) await this.repo.setStrategies(interview.id, { ...interview.strategies, keyterms });
    } catch (e) {
      console.error(`[vocabulary] interview ${interview.id}: ${errorMessage(e)}`);
    }
  }

  /**
   * Reads a pasted job posting into the skills the interview should ask about.
   * Called from setup, before Start, so the first question never waits for it.
   * A failure, a timeout or an empty reply costs the user nothing but the
   * feature: the list is empty and the interview starts without it.
   */
  async extractCompetencies(account: Account, posting: unknown): Promise<CompetencyExtraction> {
    let text = typeof posting === 'string' ? posting.trim() : '';
    const link = postingLink(text);
    if (!link && text.length < MIN_POSTING_CHARS) throw new DomainError('invalid', 'That is too short to be a job posting. Paste more of it, or start without it.');
    if (!link && text.length > MAX_POSTING_CHARS) throw new DomainError('invalid', `That is longer than ${MAX_POSTING_CHARS} characters. Paste the part of the posting that describes the job.`);
    const extractor = this.deps.extractor;
    if (!extractor) throw new DomainError('ai_unavailable', 'Reading a job posting is not enabled on this server. Start the interview without it.');
    await this.checkBudget(account);
    // A link counts against the same daily allowance, so the box cannot be used to fetch pages at will.
    await this.limit(account, `posting:${account.id}`, POSTINGS_PER_DAY, 'reading job postings');
    if (link) text = await this.readPostingLink(account, link);
    try {
      const out = await withTimeout(
        (signal) => extractor.extract(text, { interviewId: null }, signal), this.config.aiTimeoutMs, 'The job posting',
      );
      return { roleTitle: cleanRoleTitle(out.roleTitle), competencies: cleanCompetencies(out.competencies) };
    } catch (e) {
      console.error(`[posting] ${account.id}: ${errorMessage(e)}`);
      return { roleTitle: null, competencies: [] };
    }
  }

  /** The posting text of a pasted link; a refusal says to paste the text instead. */
  private async readPostingLink(account: Account, link: URL): Promise<string> {
    const pasteInstead = 'Copy the posting\'s text and paste that instead.';
    if (blockedLink(link)) throw new DomainError('invalid', `That link is not a public web page. ${pasteInstead}`);
    const fetcher = this.deps.pageFetcher;
    if (!fetcher) throw new DomainError('invalid', `This server cannot open links. ${pasteInstead}`);
    let html: string;
    try {
      html = await withTimeout((signal) => fetcher.fetchPage(link, signal), PAGE_TIMEOUT_MS, 'The posting link');
    } catch (e) {
      console.error(`[posting] ${account.id} link ${link.hostname}: ${errorMessage(e)}`);
      throw new DomainError('invalid', `We could not open that link. Some sites, like LinkedIn, only show a posting after you sign in. ${pasteInstead}`);
    }
    const text = postingFromHtml(html);
    if (text.length < MIN_POSTING_CHARS * 3) {
      throw new DomainError('invalid', `That page did not show a posting we could read. Some sites, like LinkedIn, only show it after you sign in. ${pasteInstead}`);
    }
    return text;
  }

  /** Records an answer and returns the interviewer's next turn (null when the interview is over). */
  async answer(account: Account, interviewId: string, input: AnswerInput): Promise<AnswerResult> {
    // The stored row, not the settled view: an answer is activity, so it is
    // never refused for having been idle (AUDIT 1.7).
    const interview = await this.ownInterview(account, interviewId);
    if (interview.status !== 'in_progress') throw new DomainError('conflict', 'This interview has already ended.', { status: interview.status });
    await this.checkBudget(account);
    const turns = await this.repo.listTurns(interviewId);
    const turn = turns[turns.length - 1];
    if (!turn || turn.id !== input.turnId) throw new DomainError('conflict', 'That question is no longer the current one.');
    if (turn.answer) throw new DomainError('conflict', 'That question was already answered.');

    // One request per turn does the paid work (AUDIT 1.2). The claim outlives a
    // crashed request only until it goes stale: STT and the interviewer, each retried.
    const owner = this.deps.ids.next();
    const key = `turn:${turn.id}`;
    const nowMs = this.deps.clock.now().getTime();
    const staleBefore = new Date(nowMs - (4 * this.config.aiTimeoutMs + 30_000)).toISOString();
    if (!(await this.repo.claim(key, owner, this.now(), staleBefore))) {
      throw new DomainError('conflict', 'That answer is already being saved.');
    }
    try {
      return await this.answerClaimed(account, interview, turns, turn, input);
    } finally {
      await this.repo.release(key, owner);
    }
  }

  private async answerClaimed(account: Account, interview: Interview, turns: Turn[], turn: Turn, input: AnswerInput): Promise<AnswerResult> {
    const interviewId = interview.id;

    let transcript = '';
    let words: Word[] = [];
    let audioKey: string | null = null;
    let durationMs: number | null = input.recordingMs ?? null;
    if (input.audio) {
      if (!this.stt) throw new DomainError('invalid', 'Voice answers are not enabled on this server.');
      const ext = input.audio.mime.includes('mp4') ? 'm4a' : input.audio.mime.includes('ogg') ? 'ogg' : input.audio.mime.includes('wav') ? 'wav' : 'webm';
      audioKey = `audio/${interviewId}/${turn.id}-${Date.now()}.${ext}`;
      // Stored while it is being transcribed: the candidate is waiting for the next question.
      const stored = this.deps.blobs.put(audioKey, input.audio.bytes, input.audio.mime);
      stored.catch(() => {}); // awaited below, on every path
      const stt = this.stt;
      const audio = { ...input.audio, keyterms: interview.strategies.keyterms };
      let result;
      try {
        result = await retry(
          async () => {
            simulateFailure(account, 'transcription');
            return withTimeout((signal) => stt.transcribe(audio, { step: 'transcription', interviewId, promptVersion: null }, signal), this.config.aiTimeoutMs, 'Transcription');
          },
          (e) => this.deps.onRetry?.('transcription', e),
        );
      } catch (e) {
        await stored;
        await this.fail(interview, `Transcription failed: ${errorMessage(e)}`);
        throw new DomainError('ai_unavailable', 'We could not transcribe your answer, even after retrying. The interview was saved as failed with what was captured, and it does not count toward your daily limit.');
      }
      await stored;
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
    const pitch = input.audio ? parsePitchTrack(input.pitch) : null;
    const lostAudio = input.audio ? parseLostAudio(input.lostAudio) : null;
    const answered: Turn = {
      ...turn,
      answer: {
        transcript, words, audioKey, audioMime: input.audio?.mime ?? null,
        timeToStartMs: timing.timeToStartMs, answerLengthMs: timing.answerLengthMs,
        durationMs, submittedAt: this.now(), timedOut: !!input.timedOut,
        ...(pitch ? { pitch, prosody: prosodyOf(pitch, words) } : {}),
        ...(lostAudio ? { lostAudio } : {}),
      },
    };
    // The write is the check: only a turn still unanswered takes the answer.
    if (!(await this.repo.answerTurn(turn.id, answered.answer!))) {
      throw new DomainError('conflict', 'That question was already answered.');
    }
    await this.repo.touchInterview(interviewId, this.now());
    // Ending with this answer kept (idea 5): no next question is written —
    // that would be a paid call nobody is waiting for. Either status is ready for its report.
    if (input.ending) {
      const now = this.now();
      const kept = [...turns.slice(0, -1), answered];
      const status = endStatus(interview, kept);
      await this.repo.finishInterview(interviewId, { status, endedAt: now, lastActivityAt: now });
      return { interview: (await this.repo.getInterview(interviewId))!, answered, next: null };
    }
    const all = [...turns.slice(0, -1), answered];
    // Read while the next question is being written, so it adds no wait of its own.
    const reading = input.hints === false ? null : this.betweenAnswers(interview, answered);
    const next = await this.askNext(interview, all, account);
    if (turn.kind === 'closing') {
      // The interview is already stored as completed, so nothing here can fail it.
      answered.reply = await this.closingReply(interview, all, account);
      await this.repo.setReply(turn.id, answered.reply)
        .catch((e) => console.error(`[interviewer] interview ${interviewId}: the closing reply was not saved: ${errorMessage(e)}`));
    }
    // A hint is a courtesy: one that is not ready by now is dropped, because the
    // next question is, and the candidate is waiting for it.
    const hint = reading ? await Promise.race([reading, sleep(0).then(() => null)]) : null;
    return { interview: (await this.repo.getInterview(interviewId))!, answered, next, hint };
  }

  /**
   * One look back at the answer just given. It never rejects: a hint may not
   * fail the answer, which is the record. Practice only — a real interview has no coach at the
   * table — and never on the closing turn, which is the candidate asking.
   */
  private async betweenAnswers(interview: Interview, turn: Turn): Promise<Hint | null> {
    const decider = this.deps.decider;
    if (!decider || interview.mode !== 'practice' || interview.format === 'one_way' || turn.kind === 'closing') return null;
    if (!turn.answer?.transcript.trim()) return null;
    try {
      const results = await withTimeout(
        (signal) => decider.decide({ turn, transcript: turn.answer!.transcript, questions: HINT_QUESTIONS, signal }),
        // Short on purpose: past this the next question is on its way.
        2500, 'The between-answer reading',
      );
      return hintFor(results, turn, decider.id);
    } catch (e) {
      // Logged, not shown: the candidate has a question to listen to.
      console.error(`[hint] interview ${interview.id}: ${errorMessage(e)}`);
      return null;
    }
  }

  /** The interviewer's answer to the candidate's own questions. One try, and a stock line if it fails: they are waiting. */
  private async closingReply(interview: Interview, turns: Turn[], account: Account): Promise<string> {
    try {
      simulateFailure(account, 'interviewer');
      return await withTimeout(
        (signal) => this.deps.interviewer.reply({ interview, turns, mainQuestions: interview.questions, signal }),
        Math.min(REPLY_TIMEOUT_MS, this.config.aiTimeoutMs), 'The closing reply',
      );
    } catch (e) {
      console.error(`[interviewer] interview ${interview.id}: closing reply: ${errorMessage(e)}`);
      return STOCK_REPLY;
    }
  }

  /**
   * Adds the numbers the browser works out from a recording after sending it:
   * its pitch track and the stretches the microphone lost. The answer is
   * already stored, so they come on their own request and nothing waits for
   * them. The first of each sent is kept.
   */
  async addAnswerNumbers(account: Account, interviewId: string, turnId: string, numbers: { pitch?: unknown; lostAudio?: unknown }): Promise<void> {
    await this.ownInterview(account, interviewId);
    const pitch = parsePitchTrack(numbers.pitch);
    const lostAudio = parseLostAudio(numbers.lostAudio);
    if (!pitch && !lostAudio) throw new DomainError('invalid', 'That is not a pitch track or a list of lost audio.');
    const turn = (await this.repo.listTurns(interviewId)).find((t) => t.id === turnId);
    if (!turn?.answer?.audioKey) throw new DomainError('not_found', 'No recorded answer for that question.');
    const addPitch = pitch && !turn.answer.pitch;
    const addLost = !!lostAudio?.length && !turn.answer.lostAudio;
    if (!addPitch && !addLost) return;
    await this.repo.updateAnswer(turnId, {
      ...turn.answer,
      ...(addPitch ? { pitch, prosody: prosodyOf(pitch, turn.answer.words) } : {}),
      ...(addLost ? { lostAudio } : {}),
    });
  }

  /** End by the user. Its status follows what was answered (`endStatus`). */
  async end(account: Account, interviewId: string): Promise<Interview> {
    const interview = await this.ownInterview(account, interviewId);
    if (interview.status !== 'in_progress') return this.settle(interview);
    const now = this.now();
    const status = endStatus(interview, await this.repo.listTurns(interviewId));
    await this.repo.finishInterview(interviewId, { status, endedAt: now, lastActivityAt: now });
    // Whoever won (this call, or an interviewer that just completed it) is what the row says.
    return this.settle((await this.repo.getInterview(interviewId))!);
  }

  private async askNext(interview: Interview, turns: Turn[], account?: Account): Promise<Turn | null> {
    const ctx = { interview, turns, mainQuestions: interview.questions };
    let next;
    try {
      next = await retry(
        async () => {
          simulateFailure(account, 'interviewer');
          return withTimeout((signal) => this.deps.interviewer.next({ ...ctx, signal }), this.config.aiTimeoutMs, 'The interviewer');
        },
        (e) => this.deps.onRetry?.('interviewer', e),
      );
    } catch (e) {
      // The user sees the generic message below; the operator sees the provider's reason here (wrangler tail).
      console.error(`[interviewer] interview ${interview.id} failed: ${errorMessage(e)}`);
      await this.fail(interview, `Interviewer failed: ${errorMessage(e)}`);
      throw new DomainError('ai_unavailable', 'The AI interviewer is not responding, even after retrying. Your answers so far are saved; the interview was marked as failed and does not count toward your daily limit.');
    }
    if (next.kind === 'end') {
      // Only an interview still in progress completes; one the user ended stays ended (AUDIT 1.5).
      const now = this.now();
      await this.repo.finishInterview(interview.id, { status: 'completed', endedAt: now, lastActivityAt: now });
      return null;
    }
    const last = turns[turns.length - 1];
    const planned = nextTurnPlan(interview, turns, next.kind);
    const turn: Turn = {
      id: this.deps.ids.next(), interviewId: interview.id, index: turns.length, kind: next.kind,
      mainIndex: !last ? 0 : next.kind === 'question' ? last.mainIndex + 1 : last.mainIndex,
      // The code chose the type; the model's theme wins when it wrote about another one.
      type: planned.type,
      theme: next.kind === 'closing' ? null : next.theme ?? planned.theme,
      prompt: next.text, askedAt: this.now(), answer: null,
    };
    // Refused when the interview ended meanwhile, or the position is taken.
    return (await this.repo.addTurn(turn)) ? turn : null;
  }

  private async fail(interview: Interview, reason: string): Promise<void> {
    const now = this.now();
    await this.repo.finishInterview(interview.id, { status: 'failed', endedAt: now, lastActivityAt: now, failureReason: reason });
  }

  /**
   * A tab closed mid-interview leaves it in progress; after a while it reads as
   * "ended early". Only a view: reading never writes (AUDIT 1.5, 1.7).
   */
  private settle(i: Interview): Interview {
    if (i.status !== 'in_progress') return i;
    if (this.deps.clock.now().getTime() - Date.parse(i.lastActivityAt) < this.config.staleAfterMs) return i;
    return { ...i, status: 'ended_early', endedAt: i.lastActivityAt };
  }

  /** Stores what `settle` shows, unless the interview saw activity since. Returns the row as it now stands. */
  private async persistSettled(i: Interview): Promise<Interview> {
    if (this.settle(i).status === i.status) return i;
    await this.repo.finishInterview(i.id, { status: 'ended_early', endedAt: i.lastActivityAt }, i.lastActivityAt);
    return this.settle((await this.repo.getInterview(i.id)) ?? i);
  }

  /**
   * Runs `fn` holding the claim on `key`, waiting while another request holds
   * it. A claim older than `staleMs` (a crashed holder) is taken over.
   */
  private async exclusive<T>(key: string, staleMs: number, fn: () => Promise<T>): Promise<T> {
    const owner = this.deps.ids.next();
    const giveUpAt = Date.now() + staleMs;
    for (;;) {
      const now = this.deps.clock.now();
      if (await this.repo.claim(key, owner, now.toISOString(), new Date(now.getTime() - staleMs).toISOString())) break;
      if (Date.now() > giveUpAt) throw new DomainError('conflict', 'This is already being worked on. Please try again in a minute.');
      await sleep(250);
    }
    try {
      return await fn();
    } finally {
      await this.repo.release(key, owner);
    }
  }

  /** Counts one use against a per-day limit; refuses once it is reached. Unlimited accounts pass. */
  private async limit(account: Account | null | undefined, key: string, perDay: number, what: string): Promise<void> {
    if (isUnlimited(account)) return;
    const day = dayBounds(this.deps.clock.now(), this.config.capTimeZone);
    if (!(await this.repo.hit(key, perDay, day.start.toISOString()))) {
      throw new DomainError('rate_limited', `You have reached today's limit for ${what}.`, { resetsAt: day.next.toISOString() });
    }
  }

  /** Text to speech is paid per character: a daily allowance per account. */
  async allowSpeech(account: Account, perDay = 200): Promise<void> {
    await this.limit(account, `tts:${account.id}`, perDay, 'spoken questions');
  }

  /** Records a client timeline event (question spoken, warning shown, …). */
  async event(account: Account, interviewId: string, e: { type: string; turnId?: string | null; data?: Record<string, unknown> }, internal = false): Promise<void> {
    const i = await this.visibleInterview(account, interviewId);
    if (!internal && !EVENT_TYPES.has(e.type)) throw new DomainError('invalid', `Unknown event type "${e.type}".`);
    const data = e.data ?? {};
    if (JSON.stringify(data).length > 4000) throw new DomainError('invalid', 'Event data too large.');
    // A long pause, or a check-in that takes a while to write, is not an abandoned interview.
    if ((e.type === 'answer_paused' || e.type === 'answer_resumed' || e.type === 'answer_continuing'
      || e.type === 'checkpoint_opened' || e.type === 'checkpoint_closed') && i.ownerId === account.id) await this.repo.touchInterview(interviewId, this.now());
    // A stuck client cannot fill the table: a fixed allowance per interview (window '' never resets).
    if (!internal && !(await this.repo.hit(`events:${interviewId}`, this.config.eventsPerInterview, ''))) return;
    const ev: TraceEvent = { id: this.deps.ids.next(), interviewId, at: this.now(), type: e.type, turnId: e.turnId ?? null, data };
    await this.repo.saveEvent(ev);
  }

  // ---- Access ----------------------------------------------------------------

  /** Owner (not deleted) or staff. Anyone else gets "not found", never a hint. The stored row. */
  private async visibleRow(account: Account, id: string): Promise<Interview> {
    const i = await this.repo.getInterview(id);
    if (!i) throw new DomainError('not_found', 'Interview not found.');
    if (isStaff(account)) return i;
    if (i.ownerId !== account.id || i.deletedByUser) throw new DomainError('not_found', 'Interview not found.');
    return i;
  }

  private async visibleInterview(account: Account, id: string): Promise<Interview> {
    return this.settle(await this.visibleRow(account, id));
  }

  /** Only the owner may act in an interview. The stored row, not settled. */
  private async ownInterview(account: Account, id: string): Promise<Interview> {
    const i = await this.repo.getInterview(id);
    if (!i || i.ownerId !== account.id || i.deletedByUser) throw new DomainError('not_found', 'Interview not found.');
    return i;
  }

  async history(account: Account): Promise<Interview[]> {
    const list = await this.repo.listInterviews({ ownerId: account.id, includeDeleted: false });
    return list.map((i) => this.settle(i));
  }

  /**
   * What History charts: one trend point per interview (idea 14, oldest
   * first, from its latest ready report), and one series per theme with a
   * point per answered main question (oldest first). Follow-ups are part of the
   * same story, so they are not points of their own.
   */
  async historySummary(account: Account): Promise<HistorySummary> {
    const list = (await this.repo.listInterviews({ ownerId: account.id, includeDeleted: false, limit: 500 })).map((i) => this.settle(i));
    if (!list.length) return { points: [], themes: [], topFix: null };
    const parts = await this.repo.turnsAndReports(list.map((i) => i.id));
    const points: TrendPoint[] = list.map((i) => {
      const report = latestReport(parts.get(i.id)?.reports ?? []);
      const answers = report?.status === 'ready' ? report.answers : [];
      const agg = answers.length ? aggregate(answers) : null;
      const scores = answers.map((a) => a.score).filter((x): x is number => typeof x === 'number');
      return {
        id: i.id, startedAt: i.startedAt, mode: i.mode, drill: !!(i.drillInterviewId || i.drillTurnId),
        score: scores.length ? Math.round((scores.reduce((a, b) => a + b, 0) / scores.length) * 10) / 10 : null,
        fillerPerMinute: agg?.fillerPerMinute ?? null,
        answerLengthMs: agg?.medianAnswerLengthMs ?? null,
        wpm: agg?.medianWpm ?? null,
        timeToStartMs: agg?.medianTimeToStartMs ?? null,
        pitchRangeST: agg?.pitchRangeST ?? null,
      };
    });
    const byTheme = new Map<QuestionTheme, ThemePoint[]>();
    for (const i of [...list].sort((a, b) => a.startedAt.localeCompare(b.startedAt))) {
      const part = parts.get(i.id);
      const report = latestReport(part?.reports ?? []);
      const feedback = new Map((report?.status === 'ready' ? report.answers : []).map((a) => [a.turnId, a]));
      for (const t of part?.turns ?? []) {
        const type = turnType(t);
        // Answers from before themes existed have none: they belong to no series.
        if (!t.answer || t.kind !== 'question' || !isThemedType(type) || !t.theme) continue;
        const theme = t.theme;
        const fb = feedback.get(t.id);
        const series = byTheme.get(theme) ?? [];
        series.push({ turnId: t.id, interviewId: i.id, startedAt: i.startedAt, score: fb?.score ?? null, fillerPerMinute: fb?.measures.fillerPerMinute ?? null });
        byTheme.set(theme, series);
      }
    }
    const themes: ThemeTrend[] = QUESTION_THEMES.filter((t) => byTheme.has(t)).map((theme) => ({ theme, points: byTheme.get(theme)! }));
    // The newest ready report's top fix (idea 1): the next interview starts with it in mind.
    const topFix = await this.topFix(account);
    return { points: points.sort((a, b) => a.startedAt.localeCompare(b.startedAt)), themes, topFix };
  }

  /**
   * The top fix of the newest ready report (idea 1) — the cheap read the setup
   * page makes before every interview: a few rows and their reports, no turns,
   * no measures. listInterviews comes newest first, so the first hit is it.
   */
  async topFix(account: Account): Promise<string | null> {
    const list = await this.repo.listInterviews({ ownerId: account.id, includeDeleted: false, limit: 25 });
    for (const i of list) {
      const rep = latestReport(await this.repo.listReports(i.id));
      if (rep?.status === 'ready' && rep.fixes[0]) return rep.fixes[0].text;
    }
    return null;
  }

  /**
   * Every attempt at the question a drill repeats, oldest first, with the
   * arithmetic between this one and the one before (docs/plan/3-drill.md). Null when this is
   * not a drill, or its source is gone or hidden: a drill outlives its source,
   * and then opens as an ordinary one-question report with no comparison.
   */
  async drillComparison(account: Account, id: string): Promise<DrillComparison | null> {
    const drill = await this.visibleInterview(account, id);
    const sourceId = drill.drillInterviewId;
    const turnId = drill.drillTurnId;
    if (!sourceId || !turnId) return null;
    const source = await this.repo.getInterview(sourceId);
    if (!source || source.deletedByUser || source.ownerId !== drill.ownerId) return null;
    const sourceTurn = (await this.repo.listTurns(sourceId)).find((t) => t.id === turnId);
    if (!sourceTurn) return null;
    const later = await this.repo.listDrills(sourceId, turnId, drill.ownerId);
    const list = [source, ...later.filter((i) => i.id !== source.id)];
    const parts = await this.repo.turnsAndReports(list.map((i) => i.id));
    const attempts = list.map((i) => ({
      interviewId: i.id, startedAt: i.startedAt,
      // The source answers that turn; a drill has one turn, its own copy of the question.
      // A drill of a live interview still in progress has no report yet: not measured, not zero.
      measures: attemptMeasures(this.feedbackOf(parts.get(i.id), i.id === sourceId ? turnId : null)),
    }));
    return { question: sourceTurn.prompt, attempts, ...compareAttempts(attempts, attempts.findIndex((x) => x.interviewId === drill.id)) };
  }

  /** The latest ready report's judgement of one attempt's answer, or null when it has none. */
  private feedbackOf(part: { turns: Turn[]; reports: Report[] } | undefined, turnId: string | null): AnswerFeedback | null {
    if (!part) return null;
    const turn = turnId ? part.turns.find((t) => t.id === turnId) : part.turns[0];
    const report = latestReport(part.reports);
    if (!turn || report?.status !== 'ready') return null;
    return report.answers.find((a) => a.turnId === turn.id) ?? null;
  }

  async view(account: Account, id: string): Promise<InterviewView> {
    const interview = await this.visibleInterview(account, id);
    const [turns, reports, grades] = await Promise.all([this.repo.listTurns(id), this.repo.listReports(id), this.repo.listGrades(id)]);
    const report = latestReport(reports);
    const rating = report ? grades.find((g) => g.metric === 'usefulness' && g.target.kind === 'report' && g.reportId === report.id && g.author === interview.ownerId) ?? null : null;
    // Self-ratings are about the answer, so they survive a new report; objections and
    // replies are about points of one report, so they come from the one on screen.
    const feedback = grades.filter((g) => isTalkBack(g) && (g.metric === SELF_SCORE_METRIC || g.reportId === (report?.id ?? null)));
    return { interview, turns, report, rating, feedback };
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
    await this.ownInterview(account, id);
    await this.repo.hideInterview(id, this.now());
  }

  /**
   * Erases one interview for the owner and the team alike: recordings,
   * transcript, report and logs. Irreversible. It still counts toward today's limits.
   */
  async deletePermanently(account: Account, id: string): Promise<void> {
    await this.ownInterview(account, id);
    await this.deps.blobs.removePrefix(`audio/${id}/`);
    const day = dayBounds(this.deps.clock.now(), this.config.capTimeZone);
    await this.repo.deleteInterview(id, day.start.toISOString());
  }

  /**
   * Self-serve erasure (idea 26): removes the account, its interviews and their recordings.
   * Irreversible. The user asks for it explicitly; nothing here is a normal run.
   */
  async erase(account: Account): Promise<void> {
    const list = await this.repo.listInterviews({ ownerId: account.id, includeDeleted: true, limit: 100_000 });
    for (const i of list) await this.deps.blobs.removePrefix(`audio/${i.id}/`);
    await this.repo.purgeOwner(account.id);
  }

  /** Blocks a request once an account's AI spend for the day passes its cap (idea 25). */
  private async checkBudget(account: Account): Promise<void> {
    if (isUnlimited(account)) return;
    const day = dayBounds(this.deps.clock.now(), this.config.capTimeZone);
    const spent = await this.repo.costTodayByOwner(account.id, day.start.toISOString());
    if (spent >= this.config.dailyCostUsd) {
      throw new DomainError(
        'rate_limited',
        `You have reached today's AI usage limit. It resets when your daily questions do.`,
        { resetsAt: day.next.toISOString() },
      );
    }
  }

  /** Puts back an interview the owner just removed from their History (AUDIT-REFRESH U8). */
  async restore(account: Account, id: string): Promise<void> {
    const i = await this.repo.getInterview(id);
    if (!i || i.ownerId !== account.id) throw new DomainError('not_found', 'Interview not found.');
    await this.repo.restoreInterview(id);
  }

  // ---- Reports ---------------------------------------------------------------

  /** Returns the current report, producing one if there is none (or `force`). */
  async report(account: Account, id: string, opts: { force?: boolean } = {}, onToken?: (t: string) => void): Promise<Report> {
    const interview = await this.persistSettled(await this.visibleRow(account, id));
    if (interview.status === 'in_progress') throw new DomainError('conflict', 'The interview is still in progress.');
    const before = await this.repo.listReports(id);
    const existing = latestReport(before);
    if (existing && existing.status === 'ready' && !opts.force) return existing;
    const seen = new Set(before.map((r) => r.id));
    // Single flight (AUDIT 1.4): one analyzer run per interview at a time; a
    // caller that waited gets the report the run it waited on produced.
    return this.exclusive(`report:${id}`, this.reportStaleMs(interview), async () => {
      const reports = await this.repo.listReports(id);
      const fresh = latestReport(reports.filter((r) => !seen.has(r.id)));
      if (fresh) return fresh;
      const latest = latestReport(reports);
      if (latest && latest.status === 'ready' && !opts.force) return latest;
      await this.checkBudget(account);
      const key = `report:${account.id}`;
      await this.limit(account, key, this.config.reportsPerDay, 'report generations');
      const report = await this.produceReport(interview, this.deps.analyzer, account, onToken);
      // A failed run gave the user nothing, so it should not spend the allowance (AUDIT-REFRESH §8).
      if (report.status === 'failed') await this.repo.refund(key);
      return report;
    });
  }

  /**
   * The report so far, asked for in the middle of a practice interview: the same
   * analyzer, over the answers given up to now, under the same budget and a
   * daily limit of its own. Nothing is written down — no report row, no grades —
   * so the interview carries on and the final report is written afresh over
   * every answer when it ends.
   */
  async checkpoint(account: Account, id: string, onToken?: (t: string) => void): Promise<Checkpoint> {
    const interview = await this.ownInterview(account, id);
    if (interview.status !== 'in_progress') throw new DomainError('conflict', 'This interview has already ended.');
    // A check-in is a practice aid, and the one-way format is one take on its
    // own clock: neither of them has a moment to stop in.
    if (interview.mode !== 'practice' || interview.format === 'one_way') {
      throw new DomainError('conflict', 'A check-in is offered in Practice only.');
    }
    const turns = (await this.repo.listTurns(id)).filter((t) => t.answer);
    if (turns.length === 0) throw new DomainError('conflict', 'Answer a question first, then you can check how it is going.');
    await this.checkBudget(account);
    const key = `checkpoint:${account.id}`;
    await this.limit(account, key, this.config.checkpointsPerDay, 'check-ins');
    try {
      const draft = await this.analyzeTurns(interview, this.deps.analyzer, turns, account, onToken, true);
      const { band, confidence } = verdictBand(draft.answers);
      const report: Report = {
        // Not a stored report: the id names this answer set, not a row.
        id: this.deps.ids.next(), interviewId: interview.id, createdAt: this.now(), status: 'ready', analyzer: this.deps.analyzer.id,
        promptVersion: draft.promptVersion, model: draft.model, answers: draft.answers, fixes: draft.fixes,
        verdict: draft.verdict ?? null, sample: draft.sample ?? null, band, confidence, lastTime: draft.lastTime ?? null,
        ...(draft.skills ? { skills: draft.skills } : {}), error: null,
      };
      return { report, answered: turns.length, total: interview.questions, turns };
    } catch (e) {
      // Nothing was given, so nothing is spent.
      await this.repo.refund(key);
      throw new DomainError('ai_unavailable', errorMessage(e));
    }
  }

  /** How long a report run may hold its claim: sized for every question having three follow-ups. */
  private reportStaleMs(i: Interview): number {
    return 2 * reportTimeout(this.config.reportTimeoutMs, i.questions * (1 + MAX_FOLLOW_UPS)) + 10_000;
  }

  /**
   * The previous report's top fix (idea 1): the first fix of the newest ready
   * report written before this interview started, from any of the owner's
   * interviews — a drill's fix is as real as a live one's.
   */
  private async previousTopFix(interview: Interview): Promise<{ fix: string } | null> {
    const rows = await this.repo.listInterviews({ ownerId: interview.ownerId, limit: 25 });
    const earlier = rows
      // Equal start instants count too: two interviews begun in the same
      // millisecond still have an earlier and a later one by id.
      .filter((r) => r.id !== interview.id && r.startedAt <= interview.startedAt)
      .sort((a, b) => b.startedAt.localeCompare(a.startedAt) || (a.id < b.id ? 1 : -1));
    for (const row of earlier) {
      const rep = latestReport(await this.repo.listReports(row.id));
      if (rep?.status === 'ready' && rep.fixes[0]) return { fix: rep.fixes[0].text };
    }
    return null;
  }

  /** One analyzer run over these turns. Shared by the final report and a mid-interview check-in. The lastTime here carries the fix text. */
  private async analyzeTurns(interview: Interview, analyzer: AnalyzerStrategy, turns: Turn[], account?: Account, onToken?: (t: string) => void, partial = false): Promise<ReportDraft & { lastTime: Report['lastTime'] }> {
    const audio = analyzer.listens ? await this.recordings(turns) : undefined;
    // Idea 1: the analyzer also answers how this interview did on the previous
    // report's top fix, when the owner has one. An analyzer that cannot answer
    // it ignores it, and a missing one costs nothing.
    const previousFix = partial ? null : await this.previousTopFix(interview);
    // Nobody is waiting mid-sentence for a report, so an overloaded model gets longer to recover.
    const draft = await retry(
      async () => {
        simulateFailure(account, 'report');
        return withTimeout((signal) => analyzer.analyze({ interview, turns, signal, audio, onToken, partial, lastTime: previousFix }), (analyzer.listens ? 3 : 1) * reportTimeout(this.config.reportTimeoutMs, turns.length), 'The report');
      },
      (e) => this.deps.onRetry?.('report', e),
      [2000, 5000, 10_000],
    );
    // The analyzer judged it; this names what it judged. A draft without an
    // answer (an analyzer that does not know the question) reports nothing.
    const lastTime: Report['lastTime'] = previousFix && draft.lastTime ? { fix: previousFix.fix, ...draft.lastTime } : null;
    return { ...draft, lastTime };
  }

  private async produceReport(interview: Interview, analyzer: AnalyzerStrategy, account?: Account, onToken?: (t: string) => void): Promise<Report> {
    const turns = (await this.repo.listTurns(interview.id)).filter((t) => t.answer);
    const base = { id: this.deps.ids.next(), interviewId: interview.id, createdAt: this.now(), analyzer: analyzer.id };
    if (turns.length === 0) {
      throw new DomainError('conflict', 'No answers were recorded in this interview, so there is nothing to report on.');
    }
    try {
      const draft = await this.analyzeTurns(interview, analyzer, turns, account, onToken);
      const { band, confidence } = verdictBand(draft.answers);
      // Read from the timeline, so a report produced again reads the same.
      const mark = goalMark(await this.repo.listEvents(interview.id));
      const report: Report = { ...base, status: 'ready', promptVersion: draft.promptVersion, model: draft.model, answers: draft.answers, fixes: draft.fixes,
        verdict: draft.verdict ?? null, sample: draft.sample ?? null, band, confidence, lastTime: draft.lastTime ?? null,
        ...(draft.skills ? { skills: draft.skills } : {}), ...(mark ? { goal: goalResult(mark.goal, draft.answers, mark.splitAt) } : {}), error: null };
      await this.repo.saveReport(report);
      await this.saveReportGrades(report, draft.quality ?? {}, analyzer.id);
      return report;
    } catch (e) {
      const report: Report = { ...base, status: 'failed', promptVersion: analyzer.promptVersion, model: null, answers: [], fixes: [], error: errorMessage(e) };
      await this.repo.saveReport(report);
      return report;
    }
  }

  private async recordings(turns: Turn[]): Promise<Map<string, { bytes: Uint8Array; mime: string }>> {
    const out = new Map<string, { bytes: Uint8Array; mime: string }>();
    await Promise.all(turns.map(async (t) => {
      const blob = t.answer?.audioKey ? await this.deps.blobs.get(t.answer.audioKey) : null;
      if (blob) out.set(t.id, blob);
    }));
    return out;
  }

  /** Turns a report into grades on the parts it judged: turns, spans, notes. */
  private async saveReportGrades(report: Report, quality: Record<string, number>, analyzerId: string): Promise<void> {
    // Ids are deterministic per report, so saving one report twice (or two concurrent
    // runs of it) updates its grades instead of piling duplicates (AUDIT-REFRESH §9).
    let seq = 0;
    const g = (target: GradeTarget, source: Grade['source'], metric: string, score: number | null, label: string | null = null, comment: string | null = null): Grade => ({
      id: `g:${report.id}:${seq++}`, interviewId: report.interviewId, target, source, author: source === 'ai' ? report.model ?? analyzerId : analyzerId,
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
        g(turn, 'rule', 'words_per_minute', m.wordsPerMinute ?? null, m.flags.tooFast ? 'too_fast' : m.flags.tooSlow ? 'too_slow' : 'ok'),
        g(turn, 'rule', 'pause_count', m.pauses?.length ?? null, m.flags.longPause ? 'flagged' : 'ok'),
        g(turn, 'rule', 'repeat_count', m.repeats?.length ?? 0, m.flags.repeats ? 'flagged' : 'ok'),
        g(turn, 'ai', 'rambling', m.rambling.flagged ? 1 : 0, m.rambling.flagged ? 'flagged' : 'ok', m.rambling.reason),
      );
      for (const f of m.fillers) grades.push(g({ kind: 'span', turnId: a.turnId, startMs: f.startMs, endMs: f.endMs, text: f.phrase }, 'rule', 'filler', 1, f.phrase));
      if (m.rambling.flagged && m.rambling.quote) grades.push(g({ kind: 'span', turnId: a.turnId, startMs: null, endMs: null, text: m.rambling.quote }, 'ai', 'rambling', 1, 'rambling', m.rambling.reason));
      if (quality[a.turnId] !== undefined) grades.push(g(turn, 'ai', 'quality', quality[a.turnId]!, null, a.note));
      if (a.star) {
        for (const el of ['situation', 'task', 'action', 'result'] as const) {
          grades.push(g(turn, 'ai', `star_${el}`, a.star[el], a.star[el] <= 1 ? 'missing' : 'ok'));
        }
      }
    }
    await this.repo.saveGrades(grades);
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
    if (input.score != null && !Number.isFinite(input.score)) throw new DomainError('invalid', 'Score must be a number.');
    await this.checkTarget(id, input.target);
    const grade: Grade = {
      id: this.deps.ids.next(), interviewId: id, target: input.target, source: 'team', author: account.id, metric: input.metric,
      score: input.score ?? null, label: input.label ?? null, comment: input.comment ?? null,
      reportId: 'reportId' in input.target ? input.target.reportId : null, createdAt: this.now(),
    };
    await this.repo.saveGrade(grade);
    return grade;
  }

  // ---- Talk back to the feedback (§4.2, §4.14) -------------------------------

  /**
   * The user's own 1–5 for one answer, asked before our scores are shown.
   * Owner only: `grade()` is staff-only and takes any metric; this one takes a
   * single metric and a turn of their own interview, so a student can file it.
   */
  async selfRate(account: Account, id: string, input: { turnId?: unknown; score?: unknown }): Promise<Grade> {
    const interview = await this.ownInterview(account, id);
    const score = selfScore(input.score);
    if (score === null) throw new DomainError('invalid', 'Your own score is a whole number from 1 to 5.');
    const turnId = String(input.turnId ?? '');
    const turn = (await this.repo.listTurns(id)).find((t) => t.id === turnId);
    if (!turn?.answer) throw new DomainError('invalid', 'That answer is not part of this interview.');
    const report = latestReport(await this.repo.listReports(id));
    // One id per turn and person, so scoring the same answer again replaces it.
    const grade: Grade = {
      id: `self:${interview.id}:${turnId}:${account.id}`, interviewId: interview.id, target: { kind: 'turn', turnId },
      source: 'user', author: account.id, metric: SELF_SCORE_METRIC, score, label: null, comment: null,
      reportId: report?.id ?? null, createdAt: this.now(),
    };
    await this.repo.saveGrade(grade);
    return grade;
  }

  /**
   * "I disagree" or "What do you mean?" on one fix or note, with an optional
   * comment, and a short reply that quotes their own words. The objection is
   * saved before the model is asked, so a failed reply costs the user nothing
   * but the reply. No score, rating or report is touched.
   */
  async talkBack(account: Account, id: string, input: { target?: unknown; kind?: unknown; comment?: unknown }): Promise<TalkBackResult> {
    const interview = await this.ownInterview(account, id);
    const target = parseTalkBackTarget(input.target);
    const kind = parseTalkBackKind(input.kind);
    if (!target || !kind) throw new DomainError('invalid', 'Send a fix or a note of this report, and whether you disagree or want it explained.');
    const report = await this.reportTargeted(id, target);
    const fix = target.kind === 'fix' ? report.fixes[target.index]! : null;
    const turnId = fix ? fix.turnId : (target as { turnId: string }).turnId;
    const feedback = report.answers.find((a) => a.turnId === turnId)!;
    const claim = fix ? fix.text : feedback.note;
    const grade: Grade = {
      id: `talkback:${report.id}:${talkBackKey(target)}:${account.id}`, interviewId: interview.id, target, source: 'user',
      author: account.id, metric: DISAGREEMENT_METRIC, score: null, label: kind, comment: cleanComment(input.comment),
      reportId: report.id, createdAt: this.now(),
    };
    await this.repo.saveGrade(grade);

    // Caps: this report's replies, and today's AI budget (a refusal here leaves the objection saved).
    const key = `reply:${report.id}`;
    if (!(await this.repo.hit(key, REPLIES_PER_REPORT, ''))) return { grade, reply: null, replyFailed: 'cap' };
    try {
      await this.checkBudget(account);
    } catch {
      await this.repo.refund(key);
      return { grade, reply: null, replyFailed: 'budget' };
    }
    const replier = this.deps.replier;
    if (!replier) {
      await this.repo.refund(key);
      return { grade, reply: null, replyFailed: 'model' };
    }
    const turn = (await this.repo.listTurns(id)).find((t) => t.id === turnId);
    try {
      const said = await withTimeout(
        (signal) => replier.reply({
          question: turn?.prompt ?? '', answer: turn?.answer?.transcript ?? '', claim, claimKind: target.kind, kind,
          comment: grade.comment, interviewId: interview.id, signal,
        }),
        this.config.aiTimeoutMs, 'The reply',
      );
      const reply: Grade = {
        id: this.deps.ids.next(), interviewId: interview.id, target: { kind: 'turn', turnId }, source: 'ai', author: said.model,
        metric: REPLY_METRIC, score: null, label: said.quote, comment: said.text, reportId: report.id, createdAt: this.now(),
      };
      await this.repo.saveGrade(reply);
      return { grade, reply, replyFailed: null };
    } catch (e) {
      // A reply that was never written gave the user nothing: it does not spend the report's cap.
      await this.repo.refund(key);
      console.error(`[talk-back] interview ${interview.id} reply failed: ${errorMessage(e)}`);
      return { grade, reply: null, replyFailed: 'model' };
    }
  }

  /** The stored report a talk-back target points into, checked to be this interview's current one. */
  private async reportTargeted(id: string, target: TalkBackTarget): Promise<Report> {
    const report = latestReport(await this.repo.listReports(id));
    if (!report || report.status !== 'ready') throw new DomainError('conflict', 'There is no report to talk back to yet.');
    if (report.id !== target.reportId) throw new DomainError('conflict', 'That report has been replaced. Reload the page and try again.');
    if (target.kind === 'fix') {
      if (!Number.isInteger(target.index) || target.index < 0 || target.index >= report.fixes.length) {
        throw new DomainError('invalid', 'That is not one of the report\'s fixes.');
      }
    } else if (!report.answers.some((a) => a.turnId === target.turnId)) {
      throw new DomainError('invalid', 'That is not one of the report\'s notes.');
    }
    return report;
  }

  /**
   * Every self-rating and disagreement of every interview, and the replies: the team
   * reads them on the team screen and admins on the eval screen, read-only.
   */
  async userFeedback(account: Account): Promise<Grade[]> {
    if (!isStaff(account) && !this.isAdminEmail(account.email)) {
      throw new DomainError('forbidden', 'This list is for the team and the eval screen.');
    }
    return this.repo.listUserGrades();
  }

  /** A grade may only point at a turn or report of the interview it is filed under (AUDIT 3.4). */
  private async checkTarget(id: string, t: GradeTarget): Promise<void> {
    const bad = () => new DomainError('invalid', 'That grade target is not part of this interview.');
    const turnId = 'turnId' in t ? t.turnId : null;
    const reportId = 'reportId' in t ? t.reportId : null;
    const [turns, reports] = await Promise.all([
      turnId ? this.repo.listTurns(id) : Promise.resolve([]), reportId ? this.repo.listReports(id) : Promise.resolve([]),
    ]);
    if (turnId && !turns.some((x) => x.id === turnId)) throw bad();
    if (reportId && !reports.some((x) => x.id === reportId)) throw bad();
  }

  // ---- Team view ---------------------------------------------------------------

  private requireStaff(account: Account): void {
    if (!isStaff(account)) throw new DomainError('forbidden', 'Team view is for team and instructor accounts only.');
  }

  async teamList(account: Account): Promise<TeamRow[]> {
    this.requireStaff(account);
    // Four queries whatever the number of interviews (AUDIT 2.1).
    const [interviews, accounts, costs, ratings] = await Promise.all([
      this.allInterviews(true), this.repo.listAccounts(), this.repo.aiCostByInterview(), this.repo.latestRatings(),
    ]);
    const owners = new Map(accounts.map((a) => [a.id, a]));
    return interviews.map((i) => ({
      interview: this.settle(i), owner: ownerOf(owners, i.ownerId), rating: ratings.get(i.id) ?? null, costUsd: costs.get(i.id) ?? null,
    }));
  }

  async teamSummary(account: Account): Promise<TeamSummary> {
    return summarizeTeam(await this.teamList(account));
  }

  /** The full trace of one interview: everything needed to evaluate or replay it. */
  async trace(account: Account, id: string): Promise<Trace> {
    this.requireStaff(account);
    return this.traceOf(id);
  }

  private async traceOf(id: string): Promise<Trace> {
    const interview = await this.repo.getInterview(id);
    if (!interview) throw new DomainError('not_found', 'Interview not found.');
    const [owner, parts] = await Promise.all([this.repo.getAccount(interview.ownerId), this.repo.traceParts([id])]);
    const owners = new Map(owner ? [[owner.id, owner]] : []);
    return { interview: this.settle(interview), owner: ownerOf(owners, interview.ownerId), ...parts.get(id)! };
  }

  /**
   * T2: every interview as JSON Lines, one trace per line, audio as references
   * only. Yields line by line, reading 50 interviews per round of queries, so
   * the server can stream it (AUDIT 2.2). Staff only, checked before the first line.
   */
  exportLines(account: Account): AsyncGenerator<string> {
    this.requireStaff(account);
    return this.exportAll();
  }

  private async *exportAll(): AsyncGenerator<string> {
    const [interviews, accounts] = await Promise.all([this.allInterviews(true), this.repo.listAccounts()]);
    const owners = new Map(accounts.map((a) => [a.id, a]));
    for (let k = 0; k < interviews.length; k += 50) {
      const page = interviews.slice(k, k + 50);
      const parts = await this.repo.traceParts(page.map((i) => i.id));
      for (const i of page) {
        const trace: Trace = { interview: this.settle(i), owner: ownerOf(owners, i.ownerId), ...parts.get(i.id)! };
        yield `${JSON.stringify(trace)}\n`;
      }
    }
  }

  async exportJsonl(account: Account): Promise<string> {
    let out = '';
    for await (const line of this.exportLines(account)) out += line;
    return out;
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
    if (opts.save) {
      // A saved replay is a report run like any other, and spends the same allowance (AUDIT-REFRESH §3).
      await this.limit(account, `report:${account.id}`, this.config.reportsPerDay, 'report generations');
      const after = await this.exclusive(`report:${id}`, this.reportStaleMs(interview), () => this.produceReport(interview, analyzer));
      return { before, after };
    }
    const turns = (await this.repo.listTurns(id)).filter((t) => t.answer);
    const draft = await withTimeout((signal) => analyzer.analyze({ interview, turns, signal }), reportTimeout(this.config.reportTimeoutMs, turns.length), 'The report');
    return {
      before,
      // An eval replay has no previous report of its own behind it, so the "did
      // you fix that?" card never shows on one.
      after: { id: 'replay', interviewId: id, createdAt: this.now(), status: 'ready', analyzer: analyzer.id, error: null, ...draft, lastTime: null },
    };
  }
}

const ownerOf = (owners: Map<string, Account>, id: string): TeamRow['owner'] => {
  const o = owners.get(id);
  return { id, email: o?.email ?? '?', name: o?.name ?? '?' };
};
