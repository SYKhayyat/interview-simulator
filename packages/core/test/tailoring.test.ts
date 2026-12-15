import { describe, expect, it } from 'vitest';
import {
  cleanCompetencies, cleanRoleTitle, MAX_COMPETENCIES, MAX_POSTING_CHARS,
  cleanThemes, firstWords, MAX_STORY_THEMES, MAX_STORY_TITLE, storyInput, themeGaps,
} from '@isim/core';

describe('competencies read from a job posting', () => {
  it('keeps short distinct phrases and drops the rest', () => {
    const out = cleanCompetencies([
      '  debugging under a deadline ', 'Debugging Under a Deadline', '', null, 42, 'working in a small team',
      ['nested'], 'handling disagreement inside a small team', 'explaining tradeoffs to non-technical stakeholders',
      'writing tests', 'reviewing code', 'one phrase too many',
    ]);
    expect(out).toEqual([
      'debugging under a deadline', 'working in a small team', 'handling disagreement inside a small team',
      'explaining tradeoffs to non-technical stakeholders', 'writing tests', 'reviewing code',
    ]);
    expect(out).toHaveLength(MAX_COMPETENCIES);
  });

  it('takes nothing from a reply that is not a list', () => {
    for (const raw of [null, undefined, 'debugging', { competencies: ['a'] }, 7]) expect(cleanCompetencies(raw)).toEqual([]);
  });

  it('drops list numbering and trailing punctuation the model copies from the posting', () => {
    expect(cleanCompetencies(['1. debugging under a deadline.', '- working in a small team;']))
      .toEqual(['debugging under a deadline', 'working in a small team']);
  });

  it('caps a phrase at a readable length instead of storing a paragraph', () => {
    const [only] = cleanCompetencies(['a'.repeat(200)]);
    expect(only!.length).toBeLessThanOrEqual(60);
  });

  it('reads a role title, and refuses the models way of saying nothing', () => {
    expect(cleanRoleTitle(' Software Engineering Intern ')).toBe('Software Engineering Intern');
    for (const raw of [null, '', '  ', 'null', 'N/A', 'unknown', 5]) expect(cleanRoleTitle(raw)).toBeNull();
    expect(cleanRoleTitle('x'.repeat(200))!.length).toBeLessThanOrEqual(80);
  });

  it('an eight thousand character posting is the whole box, not a reason to fail', () => {
    expect(MAX_POSTING_CHARS).toBe(8000);
  });
});

describe('story bank rules', () => {
  it('takes a title from the first sentence when none was typed', () => {
    expect(firstWords('Our release broke on Friday. I found the bad migration and rolled it back.')).toBe('Our release broke on Friday');
    expect(storyInput({ text: 'We missed a deadline once. I fixed the plan.' }).title).toBe('We missed a deadline once');
  });

  it('keeps the title that was typed, trimmed and bounded', () => {
    const clean = storyInput({ title: '  The Friday release  ', text: 'We shipped the release on a Friday and it broke.' });
    expect(clean.title).toBe('The Friday release');
    expect(storyInput({ title: 'x'.repeat(400), text: 'A story that is long enough to be stored.' }).title.length).toBeLessThanOrEqual(MAX_STORY_TITLE);
  });

  it('refuses a story too short to be one, in words a user can act on', () => {
    expect(() => storyInput({ text: '' })).toThrow(/Write the story first/);
    expect(() => storyInput({ text: 'it broke', title: 'x' })).toThrow(/Write the story first/);
    expect(() => storyInput({ title: 'Only a title' })).toThrow();
  });

  it('keeps unknown themes, because the user may file their own', () => {
    expect(cleanThemes(['conflict', 'public speaking', 'conflict'])).toEqual(['conflict', 'public speaking']);
    expect(cleanThemes(['a', 'b', 'c', 'd', 'e', 'f'])).toHaveLength(MAX_STORY_THEMES);
    expect(cleanThemes('conflict')).toEqual([]);
    expect(cleanThemes([null, 3, '  '])).toEqual([]);
    expect(storyInput({ text: 'A long enough story to store.', themes: ['my own theme'] }).themes).toEqual(['my own theme']);
  });

  it('suggests the themes with no story yet, whatever the case', () => {
    const known = ['conflict', 'failure', 'leadership', 'teamwork'];
    const stories = [{ themes: ['Conflict'] }, { themes: ['my own theme'] }, { themes: [] }];
    expect(themeGaps(known, stories)).toEqual(['failure', 'leadership', 'teamwork']);
    expect(themeGaps(known, [])).toEqual(known);
    expect(themeGaps(known, stories.map((s) => ({ themes: [...s.themes, ...known] })))).toEqual([]);
  });
});
