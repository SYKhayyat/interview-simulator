import { describe, expect, it } from 'vitest';
import { buildPacket } from '../src/packet.ts';
import { interviewerSystem, interviewerUser } from '../src/prompts.ts';
import type { Interview } from '../src/types.ts';

const level = (l: Interview['level']) => ({ targetRole: 'Data analyst', level: l });

describe('what the interviewer is told about the role level', () => {
  it('asks at the depth of the level it was given', () => {
    expect(interviewerSystem(level('intern'), 3)).toContain('This is an internship');
    expect(interviewerSystem(level('senior'), 3)).toContain('This is a senior role: ask about their judgement');
    expect(interviewerSystem(level('lead'), 3)).toContain('This is a lead or manager role');
  });

  it('reads the level from the role title when no level was given', () => {
    const system = interviewerSystem(level(null), 3);
    expect(system).toContain('read how senior the role is from its title');
    expect(system).not.toContain('This is a senior role');
  });
});

describe('the level in the report packet', () => {
  it('travels with the interview, and is absent when nobody said', () => {
    expect(buildPacket({ targetRole: 'Data analyst', mode: 'practice', questions: 3, level: 'senior' }, []).level).toBe('senior');
    expect(buildPacket({ targetRole: 'Data analyst', mode: 'practice', questions: 3, level: null }, [])).not.toHaveProperty('level');
  });
});

describe('what the interviewer is told about follow-ups', () => {
  const system = interviewerSystem(level('mid'), 3);

  it('says one is owed, more are optional, and caps it at three', () => {
    expect(system).toContain('Every main question gets at least one follow-up');
    expect(system).toContain('Never more than three');
  });

  it('says to look for what is missing and for what does not add up', () => {
    expect(system).toContain('what an answer left out or got wrong');
    expect(system).toContain('what does not add up');
    expect(system).toContain('a name or word that reads like a mishearing');
  });

  it('lets the interviewer remark before asking, never instead of asking', () => {
    expect(system).toContain('Do not only ask');
    expect(system).toContain('a remark is never a turn on its own');
  });

  it('offers no follow-up without a decision behind it', () => {
    const user = interviewerUser('follow_up_or_next', [], 2, 3);
    expect(user).toContain('Follow-ups are not a fixed number');
    expect(user).toContain('"decision": "follow_up"');
    expect(user).toContain('"decision": "next"');
  });

  it('always asks the first follow-up, and not a second', () => {
    expect(system).toContain('Every main question gets at least one follow-up');
    const user = interviewerUser('follow_up', [], 2, 3);
    expect(user).toContain('every main question gets at least one');
    expect(user).toContain('Reply as {"follow_up"');
    expect(user).not.toContain('"decision"');
  });

  it('asks the same of the last main question, before it closes or ends', () => {
    for (const ask of ['follow_up_or_end', 'follow_up_or_closing'] as const) {
      const user = interviewerUser(ask, [], 3, 3);
      expect(user).toContain('This was the last main question. Decide whether to ask a follow-up');
      expect(user).toContain('ask one only for something real');
    }
  });
});
