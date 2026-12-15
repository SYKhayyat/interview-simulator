// Instructor assignments, the review queue and shareable reports (idea 11, idea 12).
//
// The rules live here as plain functions so they can be tested without a database;
// the Instructor class wires them to the repository. No I/O: randomness and the
// share-token hash use the platform crypto, which is computation, not a network or
// disk call. The shared-report payload is built from an allow-list of fields, never
// by stripping the full report, so ids, strategies, costs, audio links and grades
// can never leak into a link.
import { isStaff } from "./access.ts";
import { DomainError } from "./errors.ts";
import { latestReport } from "./latest.ts";
import { overallScore, turnLabels } from "./labels.ts";
import type { Clock, IdGenerator, Repository } from "./ports.ts";
import type {
  Account, Assignment, Cohort, Interview, InterviewMode, Report, ReportShare, ReportStatus, Turn,
} from "./types.ts";

// ---- Share links -----------------------------------------------------------

/** A link lives 7 days unless the owner asks for fewer; never more than 30. */
export const SHARE_DAYS_DEFAULT = 7;
export const SHARE_DAYS_MAX = 30;
/** 16 bytes = 128 random bits, the floor the brief sets for a share token. */
export const SHARE_TOKEN_BYTES = 16;
/** Join codes are short enough to read aloud, so they are rate limited hard. */
export const JOIN_ATTEMPTS_PER_HOUR = 30;

const CODE_ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ"; // Crockford base32: no I, L, O, U
const B64URL = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

/** Clamps a requested link lifetime into [1, 30] days; anything unusable is the default. */
export function clampShareDays(days: unknown): number {
  const n = typeof days === "number" && Number.isFinite(days) ? Math.floor(days) : SHARE_DAYS_DEFAULT;
  return Math.min(Math.max(n, 1), SHARE_DAYS_MAX);
}

function base64url(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i]!;
    const b1 = i + 1 < bytes.length ? bytes[i + 1]! : -1;
    const b2 = i + 2 < bytes.length ? bytes[i + 2]! : -1;
    out += B64URL[b0 >> 2];
    out += B64URL[((b0 & 3) << 4) | ((b1 < 0 ? 0 : b1) >> 4)];
    if (b1 >= 0) out += B64URL[((b1 & 15) << 2) | ((b2 < 0 ? 0 : b2) >> 6)];
    if (b2 >= 0) out += B64URL[b2 & 63];
  }
  return out;
}

/** A fresh join code: 8 Crockford-base32 characters (40 random bits), easy to read aloud. */
export function newJoinCode(length = 8): string {
  const b = crypto.getRandomValues(new Uint8Array(length));
  let out = "";
  for (const x of b) out += CODE_ALPHABET[x % CODE_ALPHABET.length]!;
  return out;
}

/** A fresh share token: 128 random bits, URL-safe. Shown to the owner exactly once. */
export function newShareToken(): string {
  return base64url(crypto.getRandomValues(new Uint8Array(SHARE_TOKEN_BYTES)));
}

/** SHA-256 of a token, in hex. Only this hash is stored, never the token itself. */
export async function hashShareToken(token: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

// ---- The shared payload -----------------------------------------------------

/** One answer in the read-only view: the coaching, never the recording or its ids. */
export interface SharedAnswer {
  label: string;
  question: string;
  note: string;
  score: number | null;
  good: string | null;
  improve: string | null;
  say: string | null;
  quotes: string[];
  fillerCount: number;
  fillerPerMinute: number | null;
  wordsPerMinute: number | null;
  wordCount: number | null;
  rambling: boolean;
}

/**
 * Exactly what a mentor sees, and nothing else. Every field is chosen from an
 * allow-list; the full report is never filtered down, so a field added to the
 * report later cannot leak through a link by accident.
 */
export interface SharedReport {
  owner: { firstName: string; role: string | null };
  interview: { startedAt: string; mode: InterviewMode; questions: number };
  report: {
    createdAt: string;
    verdict: string | null;
    band: { label: string; reason: string } | null;
    confidence: { level: "low" | "medium" | "high"; reason: string } | null;
    overall: number | null;
    fixes: string[];
    sample: string | null;
    answers: SharedAnswer[];
  } | null;
}

/** The first word of a name, falling back to a neutral word; never an email. */
export function firstNameOf(owner: Account | null): string {
  const first = (owner?.name ?? "").trim().split(/\s+/)[0] ?? "";
  return first && !first.includes("@") ? first : "Student";
}

/** Builds the read-only payload from the allow-list. `report` is null until one is ready. */
export function buildSharedReport(input: {
  interview: Interview;
  turns: Turn[];
  report: Report | null;
  firstName: string;
}): SharedReport {
  const { interview, turns, report, firstName } = input;
  const ready = report && report.status === "ready" ? report : null;
  const labels = turnLabels(turns);
  return {
    owner: { firstName, role: interview.targetRole },
    interview: { startedAt: interview.startedAt, mode: interview.mode, questions: interview.questions },
    report: ready
      ? {
        createdAt: ready.createdAt,
        verdict: ready.verdict ?? null,
        band: ready.band ?? null,
        confidence: ready.confidence ?? null,
        overall: overallScore(ready.answers),
        fixes: ready.fixes.map((f) => f.text),
        sample: ready.sample?.text ?? null,
        answers: ready.answers.map((a) => {
          const t = turns.find((x) => x.id === a.turnId);
          const m = a.measures;
          return {
            label: labels.get(a.turnId) ?? "Answer",
            question: t?.prompt ?? "",
            note: a.note,
            score: a.score ?? null,
            good: a.good ?? null,
            improve: a.improve ?? null,
            say: a.say ?? null,
            quotes: a.quotes,
            fillerCount: m.fillerCount,
            fillerPerMinute: m.fillerPerMinute ?? null,
            wordsPerMinute: m.wordsPerMinute ?? null,
            wordCount: m.wordCount ?? null,
            rambling: m.rambling.flagged,
          };
        }),
      }
      : null,
  };
}

// ---- Review queue -----------------------------------------------------------

/** Failed reports first, then the AI's least certain: null confidence reads as lowest. */
export function reviewRank(status: ReportStatus, confidence: "low" | "medium" | "high" | null): number {
  if (status === "failed") return 0;
  if (confidence === null) return 1;
  return confidence === "low" ? 2 : confidence === "medium" ? 3 : 4;
}

/** Orders the queue: failed on top, then lowest confidence, newest first within a rank. */
export function orderReviewQueue<T extends { reportStatus: ReportStatus; confidence: "low" | "medium" | "high" | null; startedAt: string }>(rows: T[]): T[] {
  return [...rows].sort(
    (a, b) => reviewRank(a.reportStatus, a.confidence) - reviewRank(b.reportStatus, b.confidence) || b.startedAt.localeCompare(a.startedAt),
  );
}

/** The fix that appears most often across a set of reports; ties break alphabetically. */
export function mostCommonFix(fixTexts: string[]): { text: string; count: number } | null {
  if (!fixTexts.length) return null;
  const counts = new Map<string, number>();
  for (const t of fixTexts) counts.set(t, (counts.get(t) ?? 0) + 1);
  let best: { text: string; count: number } | null = null;
  for (const [text, count] of counts) {
    if (!best || count > best.count || (count === best.count && text.localeCompare(best.text) < 0)) best = { text, count };
  }
  return best;
}

// ---- View shapes ------------------------------------------------------------

export interface InstructorCohort {
  cohort: Cohort;
  memberCount: number;
  assignmentCount: number;
}

export interface CohortProgress {
  cohort: { id: string; name: string };
  students: { id: string; name: string; email: string; assignments: number; done: number }[];
  topFix: { text: string; count: number } | null;
}

export interface OpenAssignment {
  id: string;
  cohortId: string;
  cohortName: string;
  instructorName: string;
  targetRole: string | null;
  mode: InterviewMode;
  questions: number;
  dueAt: string | null;
  started: boolean;
}

export interface ReviewQueueRow {
  interviewId: string;
  startedAt: string;
  targetRole: string | null;
  ownerName: string;
  ownerEmail: string;
  reportStatus: ReportStatus;
  confidence: "low" | "medium" | "high" | null;
  overall: number | null;
  reviewed: boolean;
}

export interface ShareListing {
  id: string;
  interviewId: string;
  targetRole: string | null;
  createdAt: string;
  expiresAt: string;
  revokedAt: string | null;
  active: boolean;
}

export interface NewShare extends ShareListing {
  /** The token itself, shown once. Only its hash is stored, so it cannot be recovered later. */
  token: string;
  url: string;
}

export interface InstructorDeps {
  repo: Repository;
  clock: Clock;
  ids: IdGenerator;
}

const isUniqueViolation = (e: unknown): boolean => e instanceof Error && /unique/i.test(e.message);

/** The link is dead for wrong, expired and revoked alike, and says so identically. */
const LINK_GONE = "This link is not valid or has expired.";

export class Instructor {
  constructor(private readonly d: InstructorDeps) {}

  private now(): string {
    return this.d.clock.now().toISOString();
  }

  private requireStaff(account: Account): void {
    if (!isStaff(account)) throw new DomainError("forbidden", "That is for team and instructor accounts only.");
  }

  /** The cohort's own instructor, or any staff member. Never a student, never another cohort. */
  private requireCohortInstructor(account: Account, cohort: Cohort): void {
    if (account.id !== cohort.instructorId && !isStaff(account)) {
      throw new DomainError("forbidden", "Only this cohort's instructor can do that.");
    }
  }

  // ---- Cohorts ----------------------------------------------------------------

  async createCohort(account: Account, name: string): Promise<Cohort> {
    const trimmed = (name ?? "").trim().slice(0, 120);
    if (!trimmed) throw new DomainError("invalid", "Give the cohort a name.");
    // The join code is random and unique; a collision (astronomically rare) draws a new one.
    for (let attempt = 0; attempt < 5; attempt++) {
      const cohort: Cohort = { id: this.d.ids.next(), instructorId: account.id, name: trimmed, joinCode: newJoinCode(), createdAt: this.now() };
      try {
        await this.d.repo.createCohort(cohort);
        await this.d.repo.addCohortMember(cohort.id, account.id, cohort.createdAt);
        return cohort;
      } catch (e) {
        if (!isUniqueViolation(e)) throw e;
      }
    }
    throw new DomainError("conflict", "Could not allocate a join code. Please try again.");
  }

  /** Students join with a code. Rate limited, and it tells them who will see their work. */
  async joinCohort(account: Account, code: string): Promise<{ cohort: Cohort; instructorName: string }> {
    const c = (code ?? "").trim().toUpperCase();
    if (!c) throw new DomainError("invalid", "Enter the join code.");
    const hour = new Date(this.d.clock.now());
    hour.setUTCMinutes(0, 0, 0);
    if (!(await this.d.repo.hit(`join:${account.id}`, JOIN_ATTEMPTS_PER_HOUR, hour.toISOString()))) {
      throw new DomainError("rate_limited", "Too many join attempts. Please wait a little and try again.");
    }
    const cohort = await this.d.repo.getCohortByJoinCode(c);
    if (!cohort) throw new DomainError("not_found", "That join code does not match a cohort.");
    await this.d.repo.addCohortMember(cohort.id, account.id, this.now());
    const instructor = await this.d.repo.getAccount(cohort.instructorId);
    return { cohort, instructorName: instructor?.name ?? "your instructor" };
  }

  /** The cohorts this account teaches, with how many students and assignments each has. */
  async listMyCohorts(account: Account): Promise<InstructorCohort[]> {
    const cohorts = await this.d.repo.listCohortsByInstructor(account.id);
    return Promise.all(cohorts.map(async (cohort) => ({
      cohort,
      memberCount: await this.d.repo.countCohortMembers(cohort.id),
      assignmentCount: await this.d.repo.countAssignments(cohort.id),
    })));
  }

  /** Completion per student and the most common fix, for the cohort's own instructor or staff. */
  async cohortProgress(account: Account, cohortId: string): Promise<CohortProgress> {
    const cohort = await this.d.repo.getCohort(cohortId);
    if (!cohort) throw new DomainError("not_found", "Cohort not found.");
    this.requireCohortInstructor(account, cohort);
    const [members, assignments] = await Promise.all([
      this.d.repo.listCohortMemberAccounts(cohort.id),
      this.d.repo.listAssignmentsByCohort(cohort.id),
    ]);
    const assignmentIds = new Set(assignments.map((a) => a.id));
    const interviews = assignmentIds.size ? await this.d.repo.listInterviewsByAssignments([...assignmentIds]) : [];
    // A student has done an assignment once one of their interviews for it has ended (not merely started).
    const doneBy = new Map<string, Set<string>>();
    for (const i of interviews) {
      if (!i.assignmentId || (i.status !== "completed" && i.status !== "ended_early")) continue;
      const set = doneBy.get(i.ownerId) ?? new Set<string>();
      set.add(i.assignmentId);
      doneBy.set(i.ownerId, set);
    }
    const fixTexts: string[] = [];
    const live = interviews.filter((i) => !i.deletedByUser);
    const parts = live.length ? await this.d.repo.turnsAndReports(live.map((i) => i.id)) : new Map();
    for (const i of live) {
      const report = latestReport(parts.get(i.id)?.reports ?? []);
      if (report?.status === "ready") fixTexts.push(...report.fixes.map((f) => f.text));
    }
    return {
      cohort: { id: cohort.id, name: cohort.name },
      students: members.map((m) => ({
        id: m.id, name: m.name, email: m.email,
        assignments: assignments.length,
        done: doneBy.get(m.id)?.size ?? 0,
      })),
      topFix: mostCommonFix(fixTexts),
    };
  }

  // ---- Assignments --------------------------------------------------------------

  async createAssignment(
    account: Account,
    cohortId: string,
    input: { targetRole?: string | null; mode?: InterviewMode; questions?: number; dueAt?: string | null },
  ): Promise<Assignment> {
    const cohort = await this.d.repo.getCohort(cohortId);
    if (!cohort) throw new DomainError("not_found", "Cohort not found.");
    this.requireCohortInstructor(account, cohort);
    const mode = input.mode ?? "practice";
    if (mode !== "practice" && mode !== "interview") throw new DomainError("invalid", 'The mode must be "practice" or "interview".');
    const questions = input.questions ?? 3;
    if (!Number.isInteger(questions) || questions < 1 || questions > 10) {
      throw new DomainError("invalid", "The number of questions must be from 1 to 10.");
    }
    const targetRole = (input.targetRole ?? "").trim().slice(0, 120) || null;
    let dueAt: string | null = null;
    if (input.dueAt) {
      const t = Date.parse(input.dueAt);
      if (!Number.isFinite(t)) throw new DomainError("invalid", "The due date is not a valid date.");
      dueAt = new Date(t).toISOString();
    }
    const assignment: Assignment = {
      id: this.d.ids.next(), cohortId, instructorId: account.id, targetRole, mode, questions, dueAt, createdAt: this.now(),
    };
    await this.d.repo.createAssignment(assignment);
    return assignment;
  }

  /** The assignments a student has not started yet in the cohorts they belong to. */
  async openAssignments(account: Account): Promise<OpenAssignment[]> {
    const cohorts = await this.d.repo.listCohortsByMember(account.id);
    const mine = await this.d.repo.listInterviews({ ownerId: account.id, includeDeleted: true, limit: 1000 });
    const started = new Set(mine.map((i) => i.assignmentId).filter((x): x is string => !!x));
    const nowMs = this.d.clock.now().getTime();
    const out: OpenAssignment[] = [];
    for (const cohort of cohorts) {
      const instructor = await this.d.repo.getAccount(cohort.instructorId);
      for (const a of await this.d.repo.listAssignmentsByCohort(cohort.id)) {
        if (a.dueAt && Date.parse(a.dueAt) <= nowMs) continue; // past its due date: not open
        out.push({
          id: a.id, cohortId: cohort.id, cohortName: cohort.name,
          instructorName: instructor?.name ?? "your instructor",
          targetRole: a.targetRole, mode: a.mode, questions: a.questions, dueAt: a.dueAt,
          started: started.has(a.id),
        });
      }
    }
    return out.sort((a, b) => (a.dueAt ?? "9999").localeCompare(b.dueAt ?? "9999"));
  }

  /** The assignment a start is for: it must exist and belong to one of the account's cohorts. */
  async resolveAssignment(account: Account, assignmentId: string): Promise<Assignment> {
    const assignment = await this.d.repo.getAssignment(assignmentId);
    if (!assignment) throw new DomainError("not_found", "That assignment does not exist.");
    if (!(await this.d.repo.isCohortMember(assignment.cohortId, account.id))) {
      throw new DomainError("not_found", "That assignment is not yours.");
    }
    return assignment;
  }

  // ---- Review queue ---------------------------------------------------------------

  /** Staff only: every interview with a report, least certain first, failed on top. */
  async reviewQueue(account: Account): Promise<ReviewQueueRow[]> {
    this.requireStaff(account);
    const page = 500;
    const interviews: Interview[] = [];
    for (let offset = 0; ; offset += page) {
      const rows = await this.d.repo.listInterviews({ includeDeleted: true, limit: page, offset });
      interviews.push(...rows);
      if (rows.length < page) break;
    }
    const accounts = new Map((await this.d.repo.listAccounts()).map((a) => [a.id, a]));
    const reviewed = await this.d.repo.listReviewedInterviewIds();
    const rows: ReviewQueueRow[] = [];
    for (let k = 0; k < interviews.length; k += 90) {
      const part = interviews.slice(k, k + 90);
      const parts = await this.d.repo.turnsAndReports(part.map((i) => i.id));
      for (const i of part) {
        const report = latestReport(parts.get(i.id)?.reports ?? []);
        if (!report) continue; // nothing to review yet
        const owner = accounts.get(i.ownerId);
        rows.push({
          interviewId: i.id, startedAt: i.startedAt, targetRole: i.targetRole,
          ownerName: owner?.name ?? "?", ownerEmail: owner?.email ?? "?",
          reportStatus: report.status,
          confidence: report.confidence?.level ?? null,
          overall: report.status === "ready" ? overallScore(report.answers) : null,
          reviewed: reviewed.has(i.id),
        });
      }
    }
    return orderReviewQueue(rows);
  }

  async markReviewed(account: Account, interviewId: string): Promise<void> {
    this.requireStaff(account);
    const interview = await this.d.repo.getInterview(interviewId);
    if (!interview) throw new DomainError("not_found", "Interview not found.");
    await this.d.repo.saveReview(interviewId, account.id, this.now());
  }

  async unmarkReviewed(account: Account, interviewId: string): Promise<void> {
    this.requireStaff(account);
    await this.d.repo.deleteReview(interviewId, account.id);
  }

  // ---- Shareable reports -------------------------------------------------------------

  /** The owner creates a read-only link. The token is returned once; only its hash is stored. */
  async createShare(account: Account, interviewId: string, days?: unknown): Promise<NewShare> {
    const interview = await this.d.repo.getInterview(interviewId);
    if (!interview || interview.ownerId !== account.id || interview.deletedByUser) {
      throw new DomainError("not_found", "Interview not found.");
    }
    const shareDays = clampShareDays(days);
    const token = newShareToken();
    const tokenHash = await hashShareToken(token);
    const createdAt = this.now();
    const expiresAt = new Date(this.d.clock.now().getTime() + shareDays * 86_400_000).toISOString();
    const share: ReportShare = { id: this.d.ids.next(), interviewId, ownerId: account.id, tokenHash, createdAt, expiresAt, revokedAt: null };
    await this.d.repo.createShare(share);
    return { ...this.listing(share, interview), token, url: `/share/${token}` };
  }

  /** The owner's links. The token is never among them: only its hash is kept. */
  async listShares(account: Account): Promise<ShareListing[]> {
    const shares = await this.d.repo.listSharesByOwner(account.id);
    const out: ShareListing[] = [];
    for (const s of shares) {
      const interview = await this.d.repo.getInterview(s.interviewId);
      out.push(this.listing(s, interview));
    }
    return out;
  }

  private listing(s: ReportShare, interview: Interview | null): ShareListing {
    const expired = Date.parse(s.expiresAt) <= this.d.clock.now().getTime();
    return {
      id: s.id, interviewId: s.interviewId, targetRole: interview?.targetRole ?? null,
      createdAt: s.createdAt, expiresAt: s.expiresAt, revokedAt: s.revokedAt,
      active: !s.revokedAt && !expired,
    };
  }

  async revokeShare(account: Account, shareId: string): Promise<void> {
    const ok = await this.d.repo.revokeShare(shareId, account.id, this.now());
    if (!ok) throw new DomainError("not_found", "That link is not yours.");
  }

  /**
   * The public read of a shared report. Wrong, expired and revoked links, and links
   * whose interview was deleted or hidden, all give the same not-found.
   */
  async sharedReport(token: string): Promise<SharedReport> {
    if (!token || typeof token !== "string") throw new DomainError("not_found", LINK_GONE);
    const share = await this.d.repo.getShareByTokenHash(await hashShareToken(token));
    if (!share || share.revokedAt || Date.parse(share.expiresAt) <= this.d.clock.now().getTime()) {
      throw new DomainError("not_found", LINK_GONE);
    }
    const interview = await this.d.repo.getInterview(share.interviewId);
    if (!interview || interview.deletedByUser) throw new DomainError("not_found", LINK_GONE);
    const [turns, reports, owner] = await Promise.all([
      this.d.repo.listTurns(share.interviewId),
      this.d.repo.listReports(share.interviewId),
      this.d.repo.getAccount(interview.ownerId),
    ]);
    return buildSharedReport({ interview, turns, report: latestReport(reports), firstName: firstNameOf(owner) });
  }
}