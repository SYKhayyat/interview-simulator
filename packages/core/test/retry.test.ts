import { describe, expect, it } from 'vitest';
import { retry } from '../src/decorators.ts';

const overloaded = () => Object.assign(new Error('gemini 503: high demand'), { status: 503 });

describe('retry', () => {
  it('waits out an overloaded provider over several tries', async () => {
    let calls = 0;
    const r = await retry(async () => { if (++calls < 4) throw overloaded(); return 'ok'; }, undefined, [1, 1, 1]);
    expect(r).toBe('ok');
    expect(calls).toBe(4);
  });

  it('gives up once the waits run out', async () => {
    let calls = 0;
    await expect(retry(async () => { calls++; throw overloaded(); }, undefined, [1, 1])).rejects.toThrow('503');
    expect(calls).toBe(3);
  });

  it('retries any other error once, at once', async () => {
    let calls = 0;
    await expect(retry(async () => { calls++; throw new Error('bad JSON'); }, undefined, [1, 1, 1])).rejects.toThrow('bad JSON');
    expect(calls).toBe(2);
  });
});
