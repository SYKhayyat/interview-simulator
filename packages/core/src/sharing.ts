// Read-only report links (§4.12). The owner makes a link, anyone who has it can
// read the report, and it stops working when it expires or the owner turns it off.
//
// What a reader sees is built from a list of allowed fields, never by stripping
// the full report, so a field added to the report later cannot leak into a link.
import { DomainError } from './errors.ts';
import { interviewLabel, overallScore, turnLabels } from './labels.ts';
import { latestReport } from './latest.ts';
import type { Clock, IdGenerator, Repository } from './ports.ts';
import type { Account, Interview, Report, ReportShare, SkillResult, Turn } from './types.ts';
import { quoteAppearsIn } from './measures.ts';

/** A link lives 7 days unless the owner picks another length; never more than 30. */
export const SHARE_DAYS_DEFAULT = 7;
export const SHARE_DAYS_MAX = 30;
/** 16 bytes = 128 random bits: too many to guess. */
export const SHARE_TOKEN_BYTES = 16;

/** Clamps a requested lifetime into 1 to 30 days; anything unusable is the default. */
export function clampShareDays(days: unknown): number {
  const n = typeof days === 'number' && Number.isFinite(days) ? Math.floor(days) : SHARE_DAYS_DEFAULT;
  return Math.min(Math.max(n, 1), SHARE_DAYS_MAX);
}

/** A fresh link token, safe to put in a URL. Shown to the owner once. */
export function newShareToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(SHARE_TOKEN_BYTES));
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** SHA-256 of a token, in hex. Only this is stored. */
export async function hashShareToken(token: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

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

/** Everything the reader of a link gets, and nothing else. */
export interface SharedReport {
  owner: { firstName: string; role: string | null };
  interview: { startedAt: string; kind: string; questions: number };
  report: {
    verdict: string | null;
    band: { label: string; reason: string } | null;
    confidence: { level: 'low' | 'medium' | 'high'; reason: string } | null;
    overall: number | null;
    fixes: { label: string; text: string }[];
    sample: { label: string; text: string } | null;
    /** What the job posting asked for; empty when none was given. */
    skills: { name: string; status: SkillResult['status']; label: string | null; quote: string | null }[];
    answers: SharedAnswer[];
  } | null;
}

/** The first word of a name, or a neutral word; never an email address. */
export function firstNameOf(owner: Account | null): string {
  const first = (owner?.name ?? '').trim().split(/\s+/)[0] ?? '';
  return first && !first.includes('@') ? first : 'Candidate';
}

/** `report` is null in the result until one is ready. */
export function buildSharedReport(input: { interview: Interview; turns: Turn[]; report: Report | null; firstName: string }): SharedReport {
  const { interview, turns, report, firstName } = input;
  const labels = turnLabels(turns);
  const labelOf = (turnId: string) => labels.get(turnId) ?? 'Answer';
  return {
    owner: { firstName, role: interview.targetRole },
    interview: { startedAt: interview.startedAt, kind: interviewLabel(interview), questions: interview.questions },
    report: report?.status !== 'ready' ? null : {
      verdict: report.verdict ?? null,
      band: report.band ? { label: report.band.label, reason: report.band.reason } : null,
      confidence: report.confidence ? { level: report.confidence.level, reason: report.confidence.reason } : null,
      overall: overallScore(report.answers),
      fixes: report.fixes.map((f) => ({ label: labelOf(f.turnId), text: f.text })),
      sample: report.sample ? { label: labelOf(report.sample.turnId), text: report.sample.text } : null,
      skills: (report.skills ?? []).map((s) => ({
        name: s.name, status: s.status, label: s.turnId ? labelOf(s.turnId) : null, quote: s.quote ?? null,
      })),
      answers: report.answers.map((a) => {
        const turn = turns.find((t) => t.id === a.turnId);
        return {
          label: labelOf(a.turnId),
          question: turn?.prompt ?? '',
          note: a.note,
          score: a.score ?? null,
          good: a.good ?? null,
          improve: a.improve ?? null,
          say: a.say ?? null,
          // As in the app: words that are not in the transcript are never shown as the candidate's.
          quotes: a.quotes.filter((q) => quoteAppearsIn(q, turn?.answer?.transcript ?? '')),
          fillerCount: a.measures.fillerCount,
          fillerPerMinute: a.measures.fillerPerMinute ?? null,
          wordsPerMinute: a.measures.wordsPerMinute ?? null,
          wordCount: a.measures.wordCount ?? null,
          rambling: a.measures.rambling.flagged,
        };
      }),
    },
  };
}

export interface ShareListing {
  id: string;
  createdAt: string;
  expiresAt: string;
  /** False once it has expired or been turned off. */
  active: boolean;
}

export interface NewShare extends ShareListing {
  /** The path of the link. It holds the token, which cannot be shown again. */
  url: string;
}

/** Wrong, expired and turned-off links all say the same, so a guess learns nothing. */
const LINK_GONE = 'This link is not valid or has expired.';

export class Sharing {
  constructor(private readonly d: { repo: Repository; clock: Clock; ids: IdGenerator }) {}

  async createShare(account: Account, interviewId: string, days?: unknown): Promise<NewShare> {
    await this.ownInterview(account, interviewId);
    const token = newShareToken();
    const now = this.d.clock.now();
    const share: ReportShare = {
      id: this.d.ids.next(), interviewId, ownerId: account.id, tokenHash: await hashShareToken(token),
      createdAt: now.toISOString(),
      expiresAt: new Date(now.getTime() + clampShareDays(days) * 86_400_000).toISOString(),
      revokedAt: null,
    };
    await this.d.repo.createShare(share);
    return { ...this.listing(share), url: `/share/${token}` };
  }

  /** This interview's links, newest first. */
  async listShares(account: Account, interviewId: string): Promise<ShareListing[]> {
    await this.ownInterview(account, interviewId);
    return (await this.d.repo.listShares(interviewId)).map((s) => this.listing(s));
  }

  async revokeShare(account: Account, shareId: string): Promise<void> {
    if (!(await this.d.repo.revokeShare(shareId, account.id, this.d.clock.now().toISOString()))) {
      throw new DomainError('not_found', 'Link not found.');
    }
  }

  /** The public read. A hidden or deleted interview takes its links with it. */
  async sharedReport(token: string): Promise<SharedReport> {
    const share = await this.d.repo.getShareByTokenHash(await hashShareToken(token));
    const interview = share && this.isActive(share) ? await this.d.repo.getInterview(share.interviewId) : null;
    if (!interview || interview.deletedByUser) throw new DomainError('not_found', LINK_GONE);
    const [turns, reports, owner] = await Promise.all([
      this.d.repo.listTurns(interview.id),
      this.d.repo.listReports(interview.id),
      this.d.repo.getAccount(interview.ownerId),
    ]);
    return buildSharedReport({ interview, turns, report: latestReport(reports), firstName: firstNameOf(owner) });
  }

  private async ownInterview(account: Account, interviewId: string): Promise<void> {
    const i = await this.d.repo.getInterview(interviewId);
    if (!i || i.ownerId !== account.id || i.deletedByUser) throw new DomainError('not_found', 'Interview not found.');
  }

  private isActive(s: ReportShare): boolean {
    return !s.revokedAt && Date.parse(s.expiresAt) > this.d.clock.now().getTime();
  }

  private listing(s: ReportShare): ShareListing {
    return { id: s.id, createdAt: s.createdAt, expiresAt: s.expiresAt, active: this.isActive(s) };
  }
}
