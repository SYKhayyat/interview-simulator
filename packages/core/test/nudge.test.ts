import { describe, expect, it } from 'vitest';
import { EXPECTED_MAX_MS, mayNudge, NUDGE_AT, NUDGE_QUIET_MS, NUDGE_TEXT, nudgeAtMs, ONE_WAY } from '@isim/core';
import type { NudgeInput } from '@isim/core';

const ok: NudgeInput = {
  mode: 'practice', format: 'standard', kind: 'question',
  elapsedMs: 200_000, quietMs: 500, enabled: true, alreadyNudged: false,
};

describe('the off-track nudge', () => {
  it('waits for 1.5 times what the question calls for', () => {
    expect(nudgeAtMs('question')).toBe(EXPECTED_MAX_MS.question * NUDGE_AT);
    expect(nudgeAtMs('follow_up')).toBe(EXPECTED_MAX_MS.follow_up * NUDGE_AT);
    // A follow-up asks for one detail, so it earns less room than a main question.
    expect(nudgeAtMs('follow_up')).toBeLessThan(nudgeAtMs('question'));
    expect(mayNudge({ ...ok, elapsedMs: nudgeAtMs('question') - 1 })).toBe(false);
    expect(mayNudge({ ...ok, elapsedMs: nudgeAtMs('question') })).toBe(true);
  });

  it('never fires in interview mode, and never in the one-way format', () => {
    expect(mayNudge({ ...ok, mode: 'interview' })).toBe(false);
    // A one-way take is one recording with nobody listening: it is not interrupted.
    expect(mayNudge({ ...ok, format: 'one_way' })).toBe(false);
    // And by construction the take is over before the nudge point anyway.
    for (const kind of ['question', 'follow_up'] as const) expect(ONE_WAY.answerMs).toBeLessThan(nudgeAtMs(kind));
  });

  it('interrupts at most once per answer', () => {
    expect(mayNudge(ok)).toBe(true);
    expect(mayNudge({ ...ok, alreadyNudged: true })).toBe(false);
  });

  it('waits for a gap between words, not mid-word', () => {
    expect(mayNudge({ ...ok, quietMs: NUDGE_QUIET_MS - 1 })).toBe(false);
    expect(mayNudge({ ...ok, quietMs: NUDGE_QUIET_MS })).toBe(true);
  });

  it('is quiet when the person turned it off', () => {
    expect(mayNudge({ ...ok, enabled: false })).toBe(false);
  });

  it('is one short line, and does not ask for a result they may have given already', () => {
    expect(NUDGE_TEXT).not.toMatch(/result/i);
    expect(NUDGE_TEXT.length).toBeLessThan(80);
  });
});
