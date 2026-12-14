import { describe, expect, it } from 'vitest';
import { encodeWav } from '../src/wav.ts';

describe('encodeWav', () => {
  it('writes a mono 16-bit file whose header matches its data', () => {
    const v = new DataView(encodeWav(new Float32Array([0, 1, -1, 2]), 24_000));
    expect(v.byteLength).toBe(52);
    expect(v.getUint32(4, true)).toBe(44);
    expect(v.getUint32(24, true)).toBe(24_000);
    expect(v.getUint32(40, true)).toBe(8);
    expect([44, 46, 48, 50].map((at) => v.getInt16(at, true))).toEqual([0, 32767, -32767, 32767]);
  });
});
