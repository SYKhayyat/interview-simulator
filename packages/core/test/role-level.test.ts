import { describe, expect, it } from 'vitest';
import { analyzerSystem, analyzerUser, interviewerSystem, QUALITY_BARS } from '../src/prompts.ts';
import { buildPacket } from '../src/packet.ts';
import { planInterview } from '../src/question-plan.ts';
import type { Interview } from '../src/types.ts';

const interview = (o: Partial<Interview> = {}): Interview => ({
  id: 'i1', ownerId: 'o1', targetRole: 'Data analyst', mode: 'practice', format: 'standard', questions: 10, mix: ['behavioral'], status: 'in_progress',
  startedAt: '2026-01-01T00:00:00Z', endedAt: null, lastActivityAt: '2026-01-01T00:00:00Z', deletedByUser: false,
  failureReason: null, strategies: { interviewer: 'x', llm: 'x', stt: 'none' }, ...o,
});

describe('the role level weighs the questions, it does not gate them', () => {
  it('keeps leadership in the plan at every level', () => {
    for (const level of ['intern', 'entry', 'mid', 'senior', 'lead', null] as const) {
      expect(planInterview(interview({ level }), 10).mains.map((m) => m.theme)).toContain('leadership');
    }
  });

  it('tells the interviewer an intern can be asked about leadership at their own scale', () => {
    const system = interviewerSystem({ targetRole: 'Data analyst', level: 'intern' }, 3);
    expect(system).toContain('leadership included, at their scale');
    expect(system).toContain('Expect less scope, not other topics');
  });
});

describe('with no level, the role title decides', () => {
  it('reads the seniority from a typed role', () => {
    const system = interviewerSystem({ targetRole: 'Senior backend engineer', level: null }, 3);
    expect(system).toContain('read how senior the role is from its title');
    expect(system).not.toContain('not what a senior would');
  });

  it('falls back to a student only with no role at all', () => {
    expect(interviewerSystem({ targetRole: null, level: null }, 3)).toContain('ask what a student or new graduate could have done, not what a senior would');
  });

  it('grades by the level targetRole points to when the packet has none', () => {
    const system = analyzerSystem();
    expect(system).toContain('with no level, at the level targetRole points to');
    expect(system).toContain('use the bar below that targetRole points to');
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

  it('says the bar for the packet\'s level again beside the interview, and none without a level', () => {
    const base = { targetRole: 'Software engineer', mode: 'practice', questions: 1 } as const;
    const intern = analyzerUser(buildPacket({ ...base, level: 'intern' }, []));
    expect(intern).toContain(`Hold every "quality" to the intern bar: ${QUALITY_BARS.intern}`);
    expect(analyzerUser(buildPacket(base, []))).not.toContain('Hold every "quality"');
  });
});
