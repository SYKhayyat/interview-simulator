import { describe, expect, it } from 'vitest';
import type { Hint } from '@isim/core';
import { LastAnswerTip } from '../src/interview/tip.tsx';
import { PRACTICE_AIDS } from '../src/lib/practice-aids.ts';
import { nodes } from './tree.ts';

const hint = { text: 'Say what changed because of you.' } as Hint;

describe('Tip on your last answer', () => {
  it('is a closed control, opened by tap or keyboard, with nothing to dismiss', () => {
    const all = nodes(LastAnswerTip({ hint, turnId: 't2' }));
    expect(all.map((n) => n.type)).toEqual(['details', 'summary', 'p']);
    expect(all[0]!.props.open).toBeUndefined();
    expect(all[1]!.text).toBe('Tip on your last answer');
    expect(all[2]!.text).toBe(hint.text);
  });

  it('is a new element for each turn, so an opened tip does not leave the next one open', () => {
    const key = (turnId: string) => nodes(LastAnswerTip({ hint, turnId }))[0]!.key;
    expect(key('t2')).not.toBe(key('t3'));
  });

  it('shows nothing when there is no tip', () => {
    expect(LastAnswerTip({ hint: null, turnId: 't2' })).toBeNull();
  });

  it('has a matching switch in setup', () => {
    expect(PRACTICE_AIDS.find((a) => a.id === 'hints')!.label).toBe('Offer a tip on my last answer');
  });
});
