import { describe, expect, it } from 'vitest';
import {
  buildSharedReport, clampShareDays, firstNameOf, hashShareToken, mostCommonFix, newJoinCode, newShareToken,
  orderReviewQueue, reviewRank, SHARE_DAYS_DEFAULT, SHARE_DAYS_MAX, SHARE_TOKEN_BYTES,
} from '../src/instructor.ts';
import type { Interview, Report, Turn } from '../src/types.ts';

const interview = (o: Partial<Interview> = {}): Interview => ({
  id: 'i1', ownerId: 'u1', targetRole: 'Data analyst', mode: 'practice', questions: 3, status: 'completed',
  startedAt: '2026-12-01T10:00:00.000Z', endedAt: '2026-12-01T10:20:00.000Z', lastActivityAt: '2026-12-01T10:20:00.000Z',
  deletedByUser: false, failureReason: null, strategies: { interviewer: 'llm', llm: 'llm', stt: 'mock' }, assignmentId: null, ...o,
});

const turn = (id: string, prompt: string, mainIndex = 0): Turn => ({
  id, interviewId: 'i1', index: 0, kind: 'question', mainIndex, prompt, askedAt: '2026-12-01T10:00:00.000Z', answer: null,
});

const measures = (o: Record<string, unknown> = {}) => ({
  fillerCount: 2, fillerPerMinute: 3.5, fillers: [], answerLengthMs: 60_000, timeToStartMs: 1_000,
  rambling: { flagged: false, quote: null, reason: null }, wordsPerMinute: 140, wordCount: 120, pauses: [], repeats: [],
  flags: { fillers: true, tooShort: false, tooLong: false, slowStart: false, rambling: false }, ...o,
}) as Report['answers'][number]['measures'];

const report = (o: Partial<Report> = {}): Report => ({
  id: 'r1', interviewId: 'i1', createdAt: '2026-12-01T10:21:00.000Z', status: 'ready', analyzer: 'hybrid', promptVersion: 'v7',
  model: 'm', answers: [{
    turnId: 't1', note: 'A clear note.', score: 4, good: 'Specific.', improve: 'Reach a result.', say: 'I said…',
    quotes: ['a quote'], measures: measures(),
  }],
  fixes: [{ turnId: 't1', text: 'State the outcome.' }], verdict: 'Good overall.', sample: { turnId: 't1', text: 'A stronger answer.' },
  band: { label: 'Promising', reason: 'r' }, confidence: { level: 'medium', reason: 'r' }, error: null, ...o,
});

describe('share link lifetime', () => {
  it('defaults to 7 days and never exceeds 30', () => {
    expect(clampShareDays(undefined)).toBe(SHARE_DAYS_DEFAULT);
    expect(clampShareDays(7)).toBe(7);
    expect(clampShareDays(30)).toBe(30);
    expect(clampShareDays(31)).toBe(SHARE_DAYS_MAX);
    expect(clampShareDays(999)).toBe(SHARE_DAYS_MAX);
    expect(clampShareDays(0)).toBe(1);
    expect(clampShareDays(-5)).toBe(1);
    expect(clampShareDays('nope')).toBe(SHARE_DAYS_DEFAULT);
    expect(clampShareDays(2.7)).toBe(2);
  });
});

describe('join codes', () => {
  it('is long enough to read, uses an unambiguous alphabet, and is random', () => {
    const code = newJoinCode();
    expect(code).toHaveLength(8);
    expect(code).toMatch(/^[0-9ABCDEFGHJKMNPQRSTVWXYZ]{8}$/); // no I, L, O, U
    const seen = new Set(Array.from({ length: 200 }, () => newJoinCode()));
    expect(seen.size).toBeGreaterThan(190); // not a fixed value
  });
});

describe('share tokens', () => {
  it('carries at least 128 random bits and is URL-safe', () => {
    expect(SHARE_TOKEN_BYTES * 8).toBeGreaterThanOrEqual(128);
    const token = newShareToken();
    expect(token).toMatch(/^[A-Za-z0-9_-]+$/); // URL-safe, no padding
    // 16 bytes encode to 22 base64url characters with no padding.
    expect(token).toHaveLength(22);
    const seen = new Set(Array.from({ length: 100 }, () => newShareToken()));
    expect(seen.size).toBe(100);
  });

  it('hashes deterministically to 64 hex characters, never the token itself', async () => {
    const token = newShareToken();
    const h1 = await hashShareToken(token);
    const h2 = await hashShareToken(token);
    expect(h1).toBe(h2);
    expect(h1).toMatch(/^[0-9a-f]{64}$/);
    expect(h1).not.toContain(token);
    expect(await hashShareToken(token + 'x')).not.toBe(h1);
  });
});

describe('firstNameOf', () => {
  it('shows the first word and never an email', () => {
    expect(firstNameOf({ name: 'Jordan Smith' } as never)).toBe('Jordan');
    expect(firstNameOf({ name: 'jordan@example.edu' } as never)).toBe('Student');
    expect(firstNameOf(null)).toBe('Student');
    expect(firstNameOf({ name: '  ' } as never)).toBe('Student');
  });
});

describe('buildSharedReport — the exact keys a mentor may see', () => {
  const built = buildSharedReport({
    interview: interview(), turns: [turn('t1', 'Tell me about a project.')], report: report(), firstName: 'Jordan',
  });

  it('has exactly the allow-listed top-level and nested keys', () => {
    expect(Object.keys(built).sort()).toEqual(['interview', 'owner', 'report']);
    expect(Object.keys(built.owner).sort()).toEqual(['firstName', 'role']);
    expect(Object.keys(built.interview).sort()).toEqual(['mode', 'questions', 'startedAt']);
    expect(built.report && Object.keys(built.report).sort()).toEqual([
      'answers', 'band', 'confidence', 'createdAt', 'fixes', 'overall', 'sample', 'verdict',
    ]);
    const a = built.report!.answers[0]!;
    expect(Object.keys(a).sort()).toEqual([
      'fillerCount', 'fillerPerMinute', 'good', 'improve', 'label', 'note', 'question', 'quotes', 'rambling',
      'say', 'score', 'wordCount', 'wordsPerMinute',
    ]);
  });

  it('carries the coaching and nothing that identifies, costs, plays or grades', () => {
    expect(built.owner).toEqual({ firstName: 'Jordan', role: 'Data analyst' });
    expect(built.report!.answers[0]!.label).toBe('Q1');
    expect(built.report!.answers[0]!.question).toBe('Tell me about a project.');
    // No ids, strategies, costs, audio links or grades anywhere in the payload.
    const flat = JSON.stringify(built);
    for (const banned of ['ownerId', 'interviewId', 'turnId', 'reportId', 'strategies', 'cost', 'audio', 'grade', 'email', 'example.edu']) {
      expect(flat).not.toContain(banned);
    }
  });

  it('is null-report until a report is ready', () => {
    expect(buildSharedReport({ interview: interview(), turns: [], report: null, firstName: 'Jo' }).report).toBeNull();
    expect(buildSharedReport({ interview: interview(), turns: [], report: report({ status: 'failed' }), firstName: 'Jo' }).report).toBeNull();
  });
});

describe('review queue order', () => {
  const row = (reportStatus: 'ready' | 'failed', confidence: 'low' | 'medium' | 'high' | null, startedAt: string) =>
    ({ reportStatus, confidence, startedAt });

  it('ranks failed first, then null, low, medium, high', () => {
    expect(reviewRank('failed', 'high')).toBe(0);
    expect(reviewRank('ready', null)).toBe(1);
    expect(reviewRank('ready', 'low')).toBe(2);
    expect(reviewRank('ready', 'medium')).toBe(3);
    expect(reviewRank('ready', 'high')).toBe(4);
  });

  it('puts failed reports on top and the least certain next, newest first within a rank', () => {
    const ordered = orderReviewQueue([
      row('ready', 'high', '2026-12-01T00:00:00Z'),
      row('failed', 'high', '2026-12-02T00:00:00Z'),
      row('ready', 'low', '2026-12-03T00:00:00Z'),
      row('ready', null, '2026-12-04T00:00:00Z'),
      row('ready', 'low', '2026-12-05T00:00:00Z'),
    ]);
    expect(ordered.map((r) => r.startedAt)).toEqual([
      '2026-12-02T00:00:00Z', // failed on top
      '2026-12-04T00:00:00Z', // null confidence (least certain)
      '2026-12-05T00:00:00Z', // low, newest first
      '2026-12-03T00:00:00Z', // low, older
      '2026-12-01T00:00:00Z', // high last
    ]);
  });
});

describe('mostCommonFix', () => {
  it('counts the most repeated fix and breaks ties alphabetically', () => {
    expect(mostCommonFix(['State the outcome.', 'State the outcome.', 'Slow down.'])).toEqual({ text: 'State the outcome.', count: 2 });
    expect(mostCommonFix(['B fix', 'A fix'])).toEqual({ text: 'A fix', count: 1 });
    expect(mostCommonFix([])).toBeNull();
  });
});