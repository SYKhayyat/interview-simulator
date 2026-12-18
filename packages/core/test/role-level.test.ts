import { describe, expect, it } from 'vitest';
import { analyzerSystem } from '../src/prompts.ts';
import { nextTurnPlan, planInterview, planQuestionTypes, themePool } from '../src/question-plan.ts';
import type { Interview, Turn } from '../src/types.ts';

const interview = (o: Partial<Interview> = {}): Interview => ({
  id: 'i1', ownerId: 'o1', targetRole: 'Data analyst', mode: 'practice', format: 'standard', questions: 10, mix: ['behavioral'], status: 'in_progress',
  startedAt: '2026-01-01T00:00:00Z', endedAt: null, lastActivityAt: '2026-01-01T00:00:00Z', deletedByUser: false,
  failureReason: null, strategies: { interviewer: 'x', llm: 'x', stt: 'none' }, ...o,
});

describe('the role level in the question plan', () => {
  it('leaves leadership out for an intern or a first-job candidate', () => {
    expect(themePool(null)).toContain('leadership');
    for (const level of ['intern', 'entry'] as const) {
      expect(themePool(level)).not.toContain('leadership');
      expect(themePool(level)).toHaveLength(5);
    }
    for (const level of ['mid', 'senior', 'lead'] as const) expect(themePool(level)).toContain('leadership');
  });

  it('plans no leadership question for intern or entry, whatever the interview id', () => {
    for (let n = 0; n < 20; n++) {
      const { mains } = planInterview(interview({ id: `i${n}`, level: 'intern' }), 10);
      expect(mains.map((m) => m.theme)).not.toContain('leadership');
    }
    expect(planQuestionTypes(10, ['behavioral'], 0, [], 'entry').mains.map((m) => m.theme)).not.toContain('leadership');
  });

  it('plans leadership for a mid-and-above candidate', () => {
    const themes = Array.from({ length: 20 }, (_, n) =>
      planInterview(interview({ id: `i${n}`, level: 'senior' }), 10).mains.map((m) => m.theme)).flat();
    expect(themes).toContain('leadership');
  });

  it('the next main question follows the level too', () => {
    const i = interview({ level: 'intern', id: 'abc' });
    const q0: Turn = { id: 't0', interviewId: 'i1', index: 0, kind: 'question', mainIndex: 0, prompt: 'q', askedAt: '', answer: null };
    for (let k = 1; k < 10; k++) {
      const turns = Array.from({ length: k }, (_, n) => ({ ...q0, id: `t${n}`, mainIndex: n }));
      expect(nextTurnPlan(i, turns, 'question').theme).not.toBe('leadership');
    }
  });
});

describe('the role level in the grading prompt', () => {
  const system = analyzerSystem();

  it('sets the bar in the quality scale for every level', () => {
    for (const line of ['intern: specific is', 'entry: as intern', 'mid: specific is', 'senior: specific is', 'lead: specific is']) {
      expect(system).toContain(line);
    }
    expect(system).toContain('The packet\'s level sets what counts as specific and convincing');
  });

  it('says the level never changes the length expected, and that STAR stays the same', () => {
    expect(system).toContain('The level never changes how long an answer should be');
    expect(system).toContain('scores the story structure the same way at every level');
  });
});
