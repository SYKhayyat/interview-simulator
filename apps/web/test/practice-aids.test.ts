import { afterEach, describe, expect, it, vi } from 'vitest';
import { aidOn, offersWarmUp, PRACTICE_AIDS, setAid } from '../src/lib/practice-aids.ts';

const store = () => {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, v); } };
};

describe('practice aids', () => {
  afterEach(() => { vi.unstubAllGlobals(); });

  it('are all on until turned off, each on its own, and stay that way', () => {
    vi.stubGlobal('localStorage', store());
    expect(PRACTICE_AIDS.every((a) => aidOn(a.id))).toBe(true);
    setAid('pause', false);
    expect(PRACTICE_AIDS.filter((a) => !aidOn(a.id)).map((a) => a.id)).toEqual(['pause']);
    setAid('pause', true);
    expect(aidOn('pause')).toBe(true);
  });

  it('keep the choices people already made on the live screen', () => {
    const s = store();
    s.setItem('isim.timer', 'off');
    s.setItem('isim.transcript', 'off');
    vi.stubGlobal('localStorage', s);
    expect([aidOn('timer'), aidOn('transcript')]).toEqual([false, false]);
  });

  it('are on when the browser refuses storage', () => {
    vi.stubGlobal('localStorage', { getItem() { throw new Error('blocked'); }, setItem() { throw new Error('blocked'); } });
    expect(() => setAid('timer', false)).not.toThrow();
    expect(aidOn('timer')).toBe(true);
  });

  it('offer the warm-up in practice only, and only when it is on', () => {
    expect(offersWarmUp('practice', true)).toBe(true);
    expect(offersWarmUp('practice', false)).toBe(false);
    expect(offersWarmUp('interview', true)).toBe(false);
  });
});
