import { afterEach, describe, expect, it, vi } from 'vitest';
import { keepScreenOn } from '../src/lib/wake-lock.ts';

const tick = () => new Promise((r) => setTimeout(r, 0));
/** A page with a screen lock that can be hidden and shown. */
function page(request?: () => Promise<unknown>) {
  const doc = Object.assign(new EventTarget(), { hidden: false });
  vi.stubGlobal('document', doc);
  vi.stubGlobal('navigator', request ? { wakeLock: { request } } : {});
  return (hidden: boolean) => { doc.hidden = hidden; doc.dispatchEvent(new Event('visibilitychange')); };
}

describe('keepScreenOn', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('takes the lock again when the page is back, and lets go at the end', async () => {
    const locks: { released: boolean; release: () => Promise<void> }[] = [];
    const show = page(async () => {
      const lock = { released: false, release: async () => { lock.released = true; } };
      locks.push(lock);
      return lock;
    });
    const stop = keepScreenOn();
    await tick();
    expect(locks).toHaveLength(1);
    locks[0]!.released = true; // the browser drops it when the page is hidden
    show(true);
    show(false);
    await tick();
    expect(locks).toHaveLength(2);
    stop();
    expect(locks[1]!.released).toBe(true);
    show(false);
    await tick();
    expect(locks).toHaveLength(2);
  });

  it('is quiet where the lock is refused or missing', async () => {
    page(async () => { throw new Error('low battery'); });
    const stop = keepScreenOn();
    await tick();
    stop();
    page();
    keepScreenOn()();
  });
});
