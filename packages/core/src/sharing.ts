// Read-only report links (§4.12). The owner makes a link, anyone who has it can
// read the report, and it stops working when it expires or the owner turns it off.
//
// The owner picks what a link shows (ShareParts). What a reader sees is built
// from a list of allowed fields, never by stripping the full report, so a field
// added to the report later cannot leak into a link.
import { DomainError } from './errors.ts';
import { latestReport } from './latest.ts';
import type { BlobStore, Clock, IdGenerator, Repository } from './ports.ts';
import type { Account, Interview, Measures, Report, ReportShare, Turn } from './types.ts';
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

/**
 * What a link shows, picked by the owner when they make it. Recordings carry
 * every word, so they bring the transcripts with them.
 */
export interface ShareParts {
  /** The overall score, the band and each answer's score. */
  scores: boolean;
  /** The verdict, the fixes, the stronger answer, each answer's coaching and its numbers. */
  feedback: boolean;
  /** Every word of every answer, and the interviewer's closing reply. */
  transcripts: boolean;
  /** The audio of each answer, its pitch and pace. */
  recordings: boolean;
}

export const ALL_SHARE_PARTS: ShareParts = { scores: true, feedback: true, transcripts: true, recordings: true };
/** Links made before the owner could choose promised scores, feedback and short quotes, and no more. */
export const OLD_LINK_PARTS: ShareParts = { scores: true, feedback: true, transcripts: false, recordings: false };

/** Anything not a clear false is shared: the owner unticks what to leave out. */
export function cleanShareParts(x: unknown): ShareParts {
  const o = (x && typeof x === 'object' ? x : {}) as Record<string, unknown>;
  const on = (k: keyof ShareParts) => o[k] !== false;
  const recordings = on('recordings');
  return { scores: on('scores'), feedback: on('feedback'), transcripts: recordings || on('transcripts'), recordings };
}

/**
 * Everything the reader of a link gets, in the shape the report screen reads.
 * Built field by field from what the owner chose, never by stripping the full
 * records, so a field added to them later cannot leak into a link.
 */
export interface SharedView {
  owner: { firstName: string };
  parts: ShareParts;
  interview: Interview;
  turns: Turn[];
  /** Null until a report is ready. */
  report: Report | null;
}

/** The first word of a name, or a neutral word; never an email address. */
export function firstNameOf(owner: Account | null): string {
  const first = (owner?.name ?? '').trim().split(/\s+/)[0] ?? '';
  return first && !first.includes('@') ? first : 'Candidate';
}

/** Stands in for an audio key: the reader fetches a recording by its turn, never by where it is stored. */
const SHARED_AUDIO = 'shared';

function sharedTurn(t: Turn, p: ShareParts): Turn {
  const a = t.answer;
  const words = p.transcripts;
  const sound = p.recordings && !!a?.audioKey;
  return {
    id: t.id, interviewId: '', index: t.index, kind: t.kind, mainIndex: t.mainIndex, type: t.type ?? null, theme: t.theme ?? null,
    prompt: t.prompt, askedAt: t.askedAt, reply: words ? t.reply ?? null : null,
    answer: !a ? null : {
      transcript: words ? a.transcript : '',
      words: words ? a.words : [],
      audioKey: sound ? SHARED_AUDIO : null,
      audioMime: sound ? a.audioMime : null,
      timeToStartMs: a.timeToStartMs, answerLengthMs: a.answerLengthMs, durationMs: a.durationMs,
      submittedAt: a.submittedAt, timedOut: a.timedOut,
      pitch: sound ? a.pitch ?? null : null,
      lostAudio: sound ? a.lostAudio ?? null : null,
      prosody: sound ? a.prosody ?? null : null,
    },
  };
}

function sharedMeasures(m: Measures, p: ShareParts): Measures {
  return {
    fillerCount: m.fillerCount, fillerPerMinute: m.fillerPerMinute,
    // Offsets point into the transcript; without it only the words themselves are left.
    fillers: m.fillers.map((f) => ({ phrase: f.phrase, offset: p.transcripts ? f.offset : -1, startMs: f.startMs, endMs: f.endMs })),
    answerLengthMs: m.answerLengthMs, timeToStartMs: m.timeToStartMs,
    rambling: { flagged: m.rambling.flagged, quote: p.transcripts ? m.rambling.quote : null, reason: m.rambling.reason },
    expectedLength: m.expectedLength ?? null,
    wordCount: m.wordCount, wordsPerMinute: m.wordsPerMinute ?? null,
    pauses: m.pauses ? m.pauses.map((x) => ({ ms: x.ms, after: p.transcripts ? x.after : '' })) : m.pauses ?? null,
    repeats: p.transcripts ? m.repeats : [],
    lostAudioMs: m.lostAudioMs,
    flags: { ...m.flags },
  };
}

function sharedReportOf(r: Report, turns: Turn[], p: ShareParts): Report {
  const { scores, feedback } = p;
  const said = (turnId: string | null | undefined) => turns.find((t) => t.id === turnId)?.answer?.transcript ?? '';
  return {
    id: '', interviewId: '', createdAt: r.createdAt, status: 'ready', analyzer: '', promptVersion: '', model: null, error: null,
    answers: r.answers.map((a) => ({
      turnId: a.turnId,
      note: feedback ? a.note : '',
      score: scores ? a.score ?? null : null,
      good: feedback ? a.good ?? null : null,
      improve: feedback ? a.improve ?? null : null,
      say: feedback ? a.say ?? null : null,
      // As in the app: words that are not in the transcript are never shown as the candidate's.
      quotes: feedback ? a.quotes.filter((q) => quoteAppearsIn(q, said(a.turnId))) : [],
      measures: sharedMeasures(a.measures, p),
      delivery: feedback ? a.delivery ?? null : null,
      star: scores ? a.star ?? null : null,
      signals: feedback ? a.signals ?? null : null,
      pitchRangeST: p.recordings ? a.pitchRangeST ?? null : null,
    })),
    fixes: feedback ? r.fixes.map((f) => ({ turnId: f.turnId, text: f.text, model: f.model ?? null })) : [],
    verdict: feedback ? r.verdict ?? null : null,
    sample: feedback && r.sample ? { turnId: r.sample.turnId, text: r.sample.text } : null,
    band: scores && r.band ? { label: r.band.label, reason: r.band.reason } : null,
    confidence: scores && r.confidence ? { level: r.confidence.level, reason: r.confidence.reason } : null,
    skills: feedback ? (r.skills ?? []).map((s) => ({
      name: s.name, status: s.status, turnId: s.turnId ?? null,
      quote: s.quote && quoteAppearsIn(s.quote, said(s.turnId)) ? s.quote : null,
    })) : [],
    goal: feedback ? r.goal ?? null : null,
    // It is about an earlier interview, which the link does not share.
    lastTime: null,
  };
}

export function buildSharedView(input: { interview: Interview; turns: Turn[]; report: Report | null; firstName: string; parts: ShareParts }): SharedView {
  const { interview: i, turns, report, firstName, parts } = input;
  return {
    owner: { firstName },
    parts,
    interview: {
      id: '', ownerId: '', targetRole: i.targetRole, mode: i.mode, format: i.format, questions: i.questions,
      mix: null, competencies: null, status: i.status, startedAt: i.startedAt, endedAt: i.endedAt, lastActivityAt: i.endedAt ?? i.startedAt,
      deletedByUser: false, failureReason: null, strategies: { interviewer: '', llm: '', stt: '' },
      drillInterviewId: null, drillTurnId: null,
    },
    turns: turns.map((t) => sharedTurn(t, parts)),
    report: report?.status === 'ready' ? sharedReportOf(report, turns, parts) : null,
  };
}

export interface ShareListing {
  id: string;
  createdAt: string;
  expiresAt: string;
  /** False once it has expired or been turned off. */
  active: boolean;
  parts: ShareParts;
}

export interface NewShare extends ShareListing {
  /** The path of the link. It holds the token, which cannot be shown again. */
  url: string;
}

/** Wrong, expired and turned-off links all say the same, so a guess learns nothing. */
const LINK_GONE = 'This link is not valid or has expired.';

export class Sharing {
  constructor(private readonly d: { repo: Repository; clock: Clock; ids: IdGenerator; blobs: BlobStore }) {}

  async createShare(account: Account, interviewId: string, days?: unknown, parts?: unknown): Promise<NewShare> {
    await this.ownInterview(account, interviewId);
    const token = newShareToken();
    const now = this.d.clock.now();
    const share: ReportShare = {
      id: this.d.ids.next(), interviewId, ownerId: account.id, tokenHash: await hashShareToken(token),
      createdAt: now.toISOString(),
      expiresAt: new Date(now.getTime() + clampShareDays(days) * 86_400_000).toISOString(),
      revokedAt: null, parts: cleanShareParts(parts),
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
  async sharedView(token: string): Promise<SharedView> {
    const share = await this.liveShare(token);
    return this.view(share.interviewId, share.parts ?? OLD_LINK_PARTS);
  }

  /** One answer's recording, for a link that shares recordings. */
  async sharedAudio(token: string, turnId: string): Promise<{ bytes: Uint8Array; mime: string }> {
    const share = await this.liveShare(token);
    if (!(share.parts ?? OLD_LINK_PARTS).recordings) throw new DomainError('not_found', 'This link does not share recordings.');
    return this.audio(share.interviewId, turnId);
  }

  /** The public sample report: one chosen interview, with everything in it. */
  async sampleView(interviewId: string): Promise<SharedView> {
    return this.view(interviewId, ALL_SHARE_PARTS);
  }

  async sampleAudio(interviewId: string, turnId: string): Promise<{ bytes: Uint8Array; mime: string }> {
    await this.visible(interviewId);
    return this.audio(interviewId, turnId);
  }

  private async liveShare(token: string): Promise<ReportShare> {
    const share = await this.d.repo.getShareByTokenHash(await hashShareToken(token));
    if (!share || !this.isActive(share)) throw new DomainError('not_found', LINK_GONE);
    return share;
  }

  private async visible(interviewId: string): Promise<Interview> {
    const interview = await this.d.repo.getInterview(interviewId);
    if (!interview || interview.deletedByUser) throw new DomainError('not_found', LINK_GONE);
    return interview;
  }

  private async view(interviewId: string, parts: ShareParts): Promise<SharedView> {
    const interview = await this.visible(interviewId);
    const [turns, reports, owner] = await Promise.all([
      this.d.repo.listTurns(interview.id),
      this.d.repo.listReports(interview.id),
      this.d.repo.getAccount(interview.ownerId),
    ]);
    return buildSharedView({ interview, turns, report: latestReport(reports), firstName: firstNameOf(owner), parts });
  }

  private async audio(interviewId: string, turnId: string): Promise<{ bytes: Uint8Array; mime: string }> {
    await this.visible(interviewId);
    const turn = (await this.d.repo.listTurns(interviewId)).find((t) => t.id === turnId);
    const blob = turn?.answer?.audioKey ? await this.d.blobs.get(turn.answer.audioKey) : null;
    if (!blob) throw new DomainError('not_found', 'No recording for that answer.');
    return blob;
  }

  private async ownInterview(account: Account, interviewId: string): Promise<void> {
    const i = await this.d.repo.getInterview(interviewId);
    if (!i || i.ownerId !== account.id || i.deletedByUser) throw new DomainError('not_found', 'Interview not found.');
  }

  private isActive(s: ReportShare): boolean {
    return !s.revokedAt && Date.parse(s.expiresAt) > this.d.clock.now().getTime();
  }

  private listing(s: ReportShare): ShareListing {
    return { id: s.id, createdAt: s.createdAt, expiresAt: s.expiresAt, active: this.isActive(s), parts: s.parts ?? OLD_LINK_PARTS };
  }
}
