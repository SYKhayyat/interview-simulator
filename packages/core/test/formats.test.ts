import { describe, expect, it } from 'vitest';
import { formatLabel, ONE_WAY, ONE_WAY_TIPS, oneWayClock, planNext, buildPacket } from '@isim/core';
import type { Interview, Turn } from '@isim/core';

const interview = (format: Interview['format'], questions = 3): Interview => ({
  id: 'i', ownerId: 'o', targetRole: null, mode: 'practice', format, questions, status: 'in_progress',
  startedAt: '', endedAt: null, lastActivityAt: '', deletedByUser: false, failureReason: null,
  strategies: { interviewer: 'scripted', llm: 'scripted', stt: 'none' },
});

const answered = (mainIndex: number, kind: Turn['kind']): Turn => ({
  id: `t${mainIndex}-${kind}`, interviewId: 'i', index: mainIndex, kind, mainIndex, prompt: 'Q', askedAt: '', answer: null,
});

describe('the one-way format', () => {
  it('never asks a follow-up, whatever the standard rules would have done', () => {
    // The standard plan wants a follow-up after every main answer; one-way does not.
    const ctx = { interview: interview('one_way', 2), turns: [answered(0, 'question')], mainQuestions: 2 };
    expect(planNext(ctx)).toEqual({ ask: 'next_question', nextMain: 1 });
    expect(planNext({ ...ctx, turns: [...ctx.turns, answered(1, 'question')] })).toEqual({ ask: 'end', nextMain: 2 });
  });

  it('still asks the follow-ups in the standard format', () => {
    const ctx = { interview: interview('standard', 2), turns: [answered(0, 'question')], mainQuestions: 2 };
    expect(planNext(ctx)).toEqual({ ask: 'follow_up', nextMain: 1 });
  });

  it('tells the report about the format, and where the interviewer cut in', () => {
    const answer = { transcript: 'hi', words: [], audioKey: null, audioMime: null, timeToStartMs: 0, answerLengthMs: 1, durationMs: 1, submittedAt: '', timedOut: false };
    const turn = (nudged: { atMs: number; text: string } | null): Turn => ({ ...answered(0, 'question'), answer: { ...answer, nudged } });
    expect(buildPacket(interview('one_way'), [turn(null)]).format).toBe('one_way');
    const standard = buildPacket(interview('standard'), [turn({ atMs: 180_000, text: 'x' }), turn(null)]);
    expect(standard).not.toHaveProperty('format');
    expect(standard.answers[0]!.nudgedAtMs).toBe(180_000);
    expect(standard.answers[1]).not.toHaveProperty('nudgedAtMs');
  });

  it('gives a fixed countdown, then a fixed recording, then no more', () => {
    const at = 0;
    expect(oneWayClock(at, 0)).toEqual({ phase: 'thinking', thinkingLeftMs: 30_000, recordingLeftMs: 120_000 });
    expect(oneWayClock(at, 29_000)).toEqual({ phase: 'thinking', thinkingLeftMs: 1_000, recordingLeftMs: 120_000 });
    expect(oneWayClock(at, 30_000)).toEqual({ phase: 'recording', thinkingLeftMs: 0, recordingLeftMs: 120_000 });
    expect(oneWayClock(at, 90_000)).toEqual({ phase: 'recording', thinkingLeftMs: 0, recordingLeftMs: 60_000 });
    expect(oneWayClock(at, 150_000)).toEqual({ phase: 'over', thinkingLeftMs: 0, recordingLeftMs: 0 });
  });

  it('never gives back time when the page is loaded again: the same anchor is further on', () => {
    // A reload re-reads the same anchor (askedAt, or the moment the question was read out),
    // so the clock carries on instead of starting fresh.
    const anchor = Date.parse('2026-12-10T15:00:00Z');
    const before = oneWayClock(anchor, Date.parse('2026-12-10T15:00:20Z'));
    const afterReload = oneWayClock(anchor, Date.parse('2026-12-10T15:00:24Z'));
    expect(afterReload.thinkingLeftMs).toBe(before.thinkingLeftMs - 4_000);
    expect(oneWayClock(anchor, anchor).thinkingLeftMs).toBe(ONE_WAY.thinkingMs);
    // A clock that has already run out is not reset by a later reading.
    expect(oneWayClock(anchor, Date.parse('2026-12-10T15:09:00Z')).phase).toBe('over');
  });

  it('has a name and a checklist for the setup screen', () => {
    expect(formatLabel('one_way')).toBe('One-way video style');
    expect(formatLabel('standard')).toBe('Standard');
    expect(ONE_WAY_TIPS.length).toBeGreaterThan(2);
    expect(ONE_WAY_TIPS.join(' ')).toMatch(/camera/i);
  });
});
