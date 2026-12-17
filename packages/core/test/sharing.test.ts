import { describe, expect, it } from 'vitest';
import {
  ALL_SHARE_PARTS, buildSharedView, cleanShareParts, clampShareDays, OLD_LINK_PARTS, firstNameOf, hashShareToken, newShareToken, SHARE_DAYS_DEFAULT, SHARE_DAYS_MAX,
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
  reply: 'We use Postgres.',
  answer: {
    transcript: 'Well, a quote from me.', words: [{ text: 'Well', startMs: 0, endMs: 300 }], audioKey: 'audio/u1/i1/t1.webm', audioMime: 'audio/webm',
    timeToStartMs: 900, answerLengthMs: 60_000, durationMs: 61_000, submittedAt: '2026-12-01T10:01:00.000Z', timedOut: false,
    pitch: null, lostAudio: null, prosody: null,
  } as Turn['answer'],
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

describe('share parts', () => {
  it('counts anything but an explicit false as shared, and a recording brings its transcript', () => {
    expect(cleanShareParts(undefined)).toEqual(ALL_SHARE_PARTS);
    expect(cleanShareParts({ scores: false, feedback: 'yes', transcripts: false, recordings: false }))
      .toEqual({ scores: false, feedback: true, transcripts: false, recordings: false });
    expect(cleanShareParts({ transcripts: false, recordings: true })).toMatchObject({ transcripts: true, recordings: true });
    expect(OLD_LINK_PARTS).toEqual({ scores: true, feedback: true, transcripts: false, recordings: false });
  });
});

describe('buildSharedView', () => {
  const input = { interview: interview(), turns: [turn('t1', 'Tell me about a project.')], report: report(), firstName: 'Jordan' };

  it('shares everything when asked, with no id or storage key that points anywhere', () => {
    const v = buildSharedView({ ...input, parts: ALL_SHARE_PARTS });
    expect(v.owner).toEqual({ firstName: 'Jordan' });
    expect(v.interview).toMatchObject({ id: '', ownerId: '', targetRole: 'Data analyst', mode: 'practice', questions: 3 });
    const a = v.turns[0]!.answer!;
    expect(a.transcript).toBe('Well, a quote from me.');
    expect(a.words).toHaveLength(1);
    expect(a.audioKey).toBe('shared');
    expect(v.turns[0]!.reply).toBe('We use Postgres.');
    const r = v.report!;
    expect(r.id).toBe('');
    expect(r.answers[0]).toMatchObject({ note: 'A clear note.', score: 4, say: 'I said…' });
    expect(r.answers[0]!.quotes).toEqual(['a quote']); // the one not in the transcript is dropped
    expect(r.fixes).toHaveLength(1);
    expect(r.lastTime).toBeNull();
    expect(JSON.stringify(v)).not.toContain('u1');
    expect(JSON.stringify(v)).not.toContain('audio/u1');
  });

  it('leaves out what the owner unticked', () => {
    const v = buildSharedView({ ...input, parts: { scores: false, feedback: true, transcripts: false, recordings: false } });
    const a = v.turns[0]!.answer!;
    expect(a.transcript).toBe('');
    expect(a.words).toEqual([]);
    expect(a.audioKey).toBeNull();
    expect(v.turns[0]!.reply).toBeNull();
    const r = v.report!;
    expect(r.answers[0]!.score).toBeNull();
    expect(r.band).toBeNull();
    expect(r.answers[0]!.note).toBe('A clear note.');
    expect(r.answers[0]!.quotes).toEqual(['a quote']);

    const bare = buildSharedView({ ...input, parts: { scores: true, feedback: false, transcripts: false, recordings: false } }).report!;
    expect(bare.answers[0]).toMatchObject({ note: '', good: null, improve: null, say: null, quotes: [] });
    expect(bare.fixes).toEqual([]);
    expect(bare.verdict).toBeNull();
    expect(bare.sample).toBeNull();
    expect(bare.answers[0]!.score).toBe(4);
  });

  it('copes with a report from before skills', () => {
    expect(buildSharedView({ ...input, report: report({ skills: undefined }), parts: ALL_SHARE_PARTS }).report!.skills).toEqual([]);
  });

  it('has no report until one is ready', () => {
    expect(buildSharedView({ ...input, report: null, parts: ALL_SHARE_PARTS }).report).toBeNull();
    expect(buildSharedView({ ...input, report: report({ status: 'failed' }), parts: ALL_SHARE_PARTS }).report).toBeNull();
  });
});
