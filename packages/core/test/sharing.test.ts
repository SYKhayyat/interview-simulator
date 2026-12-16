import { describe, expect, it } from 'vitest';
import {
  buildSharedReport, clampShareDays, firstNameOf, hashShareToken, newShareToken, SHARE_DAYS_DEFAULT, SHARE_DAYS_MAX,
  SHARE_TOKEN_BYTES,
} from '../src/sharing.ts';
import type { Interview, Report, Turn } from '../src/types.ts';

const interview = (o: Partial<Interview> = {}): Interview => ({
  id: 'i1', ownerId: 'u1', targetRole: 'Data analyst', mode: 'practice', format: 'standard', questions: 3, status: 'completed',
  startedAt: '2026-12-01T10:00:00.000Z', endedAt: '2026-12-01T10:20:00.000Z', lastActivityAt: '2026-12-01T10:20:00.000Z',
  deletedByUser: false, failureReason: null, strategies: { interviewer: 'llm', llm: 'llm', stt: 'mock' }, ...o,
});

const turn = (id: string, prompt: string, mainIndex = 0): Turn => ({
  id, interviewId: 'i1', index: 0, kind: 'question', mainIndex, prompt, askedAt: '2026-12-01T10:00:00.000Z',
  answer: { transcript: 'Well, a quote from me.' } as Turn['answer'],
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
    quotes: ['a quote', 'words nobody said'], measures: measures(),
  }],
  fixes: [{ turnId: 't1', text: 'State the outcome.' }], verdict: 'Good overall.', sample: { turnId: 't1', text: 'A stronger answer.' },
  band: { label: 'Promising', reason: 'r' }, confidence: { level: 'medium', reason: 'r' }, error: null,
  skills: [
    { name: 'SQL', status: 'shown', turnId: 't1', quote: 'a quote' },
    { name: 'Excel', status: 'not_asked' },
  ],
  ...o,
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
    expect(firstNameOf({ name: 'jordan@example.edu' } as never)).toBe('Candidate');
    expect(firstNameOf(null)).toBe('Candidate');
    expect(firstNameOf({ name: '  ' } as never)).toBe('Candidate');
  });
});

describe('buildSharedReport', () => {
  const input = { interview: interview(), turns: [turn('t1', 'Tell me about a project.')], report: report(), firstName: 'Jordan' };

  it('holds exactly the allowed fields', () => {
    expect(buildSharedReport(input)).toEqual({
      owner: { firstName: 'Jordan', role: 'Data analyst' },
      interview: { startedAt: '2026-12-01T10:00:00.000Z', kind: 'Practice mode', questions: 3 },
      report: {
        verdict: 'Good overall.', band: { label: 'Strong', reason: 'The answers were clear and specific.' }, confidence: { level: 'medium', reason: 'r' }, overall: 4,
        fixes: [{ label: 'Q1', text: 'State the outcome.' }],
        sample: { label: 'Q1', text: 'A stronger answer.' },
        skills: [
          { name: 'SQL', status: 'shown', label: 'Q1', quote: 'a quote' },
          { name: 'Excel', status: 'not_asked', label: null, quote: null },
        ],
        answers: [{
          label: 'Q1', question: 'Tell me about a project.', note: 'A clear note.', score: 4, good: 'Specific.',
          improve: 'Reach a result.', say: 'I said…',
          quotes: ['a quote'], // the one that is not in the transcript is dropped
          fillerCount: 2, wordsPerMinute: 140, wordCount: 120, rambling: false,
        }],
      },
    });
  });

  it('names the one-way format, and copes with a report from before skills', () => {
    const built = buildSharedReport({ ...input, interview: interview({ format: 'one_way' }), report: report({ skills: undefined }) });
    expect(built.interview.kind).toMatch(/one-way/i);
    expect(built.report!.skills).toEqual([]);
  });

  it('has no report until one is ready', () => {
    expect(buildSharedReport({ ...input, report: null }).report).toBeNull();
    expect(buildSharedReport({ ...input, report: report({ status: 'failed' }) }).report).toBeNull();
  });
});
