import { describe, expect, it, vi } from 'vitest';
import type { Checkpoint } from '../src/api.ts';
import { nodes } from './tree.ts';

// The router listens for the back button as it loads, and there is no browser here.
vi.stubGlobal('window', { addEventListener: () => {} });
const { GoalPicker, SoFar } = await import('../src/interview/checkpoint.tsx');

const data = {
  answered: 1, total: 4,
  turns: [{ id: 't1', kind: 'question', ordinal: 1, questionText: 'Tell me about a project.', answer: { transcript: 'We built a tool.', words: [] } }],
  report: {
    interviewId: 'i1', band: null, verdict: 'A clear start.',
    answers: [{ turnId: 't1', note: '', quotes: [], score: 3, measures: {} }],
    fixes: [{ turnId: 't1', text: 'Say what you did.' }],
    sample: { turnId: 't1', text: 'I built a tool that saved 5 hours a week.' },
  },
} as unknown as Checkpoint;

describe('The check-in', () => {
  it('shows the score, what to work on, the stronger version and the answers, and no chart', () => {
    const all = nodes(SoFar({ data, keepsFillers: true }));
    const types = all.map((n) => n.type);
    expect(types).toContain('ScoreRing');
    expect(types).toContain('AnswerCard');
    expect(all.filter((n) => n.type === 'h2').map((n) => n.text)).toEqual(['So far', 'Work on these', 'A stronger way to say it', 'Your answers so far']);
    expect(types).not.toContain('svg');
    expect(types.filter((t) => /series|chart/i.test(t))).toEqual([]);
  });

  it('offers one optional goal and no note box', () => {
    const onPick = vi.fn();
    const all = nodes(GoalPicker({ goal: 'shorter', keepsFillers: true, onPick }));
    const buttons = all.filter((n) => n.type === 'button');
    expect(buttons.map((b) => b.text)).toEqual(['Fewer filler words', 'Shorter answers', 'Fewer long silences', 'Start sooner']);
    expect(buttons.map((b) => b.props['aria-pressed'])).toEqual([false, true, false, false]);
    (buttons[3]!.props.onClick as () => void)();
    expect(onPick).toHaveBeenCalledWith('start');
    expect(all.some((n) => n.type === 'textarea' || n.type === 'input')).toBe(false);
  });

  it('does not offer a filler goal when fillers are not kept', () => {
    const labels = nodes(GoalPicker({ goal: null, keepsFillers: false, onPick: () => {} })).filter((n) => n.type === 'button').map((b) => b.text);
    expect(labels).not.toContain('Fewer filler words');
  });
});
