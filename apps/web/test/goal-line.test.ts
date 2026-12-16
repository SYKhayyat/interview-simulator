import { describe, expect, it } from 'vitest';
import type { GoalResult } from '@isim/core';
import { GoalLine, goalSentence } from '../src/screens/report/goal-line.tsx';
import { text } from './tree.ts';

const goal = (id: GoalResult['id'], before: number | null, after: number | null): GoalResult => ({ id, splitAt: 2, before, after });

describe('The goal line in the report', () => {
  it('gives the two numbers and no verdict, whichever way they went', () => {
    expect(goalSentence(goal('fillers', 6, 3))).toBe('Your goal was fewer filler words: 6 a minute before, 3 after.');
    expect(goalSentence(goal('fillers', 3, 6))).toBe('Your goal was fewer filler words: 3 a minute before, 6 after.');
    expect(goalSentence(goal('silences', 1.5, 0))).toBe('Your goal was fewer long silences: 1.5 an answer before, 0 after.');
    expect(goalSentence(goal('start', 3200, 1100))).toBe('Your goal was to start sooner: 3.2 s to your first word before, 1.1 s after.');
    expect(goalSentence(goal('shorter', 120_000, 60_000))).toMatch(/^Your goal was shorter answers: \S.* for a typical answer before, \S.* after\.$/);
  });

  it('says so in one sentence when a side was not measured', () => {
    const said = "Your goal was to start sooner, but it couldn't be measured on both sides of the check-in.";
    expect(goalSentence(goal('start', null, 900))).toBe(said);
    expect(goalSentence(goal('start', 900, null))).toBe(said);
  });

  it('shows only with a goal, and hides a filler goal when fillers are not kept', () => {
    expect(GoalLine({ goal: null, keepsFillers: true })).toBeNull();
    expect(GoalLine({ goal: undefined, keepsFillers: true })).toBeNull();
    expect(GoalLine({ goal: goal('fillers', 6, 3), keepsFillers: false })).toBeNull();
    expect(text(GoalLine({ goal: goal('fillers', 6, 3), keepsFillers: true }))).toContain('6 a minute before');
    expect(GoalLine({ goal: goal('shorter', 9000, 8000), keepsFillers: false })).not.toBeNull();
  });
});
