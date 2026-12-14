import { describe, expect, it } from 'vitest';
import { findLostAudio, lostMs, normalize, parseLostAudio } from '../src/lost-audio.ts';
import { measureAnswer } from '../src/measures.ts';
import type { Word } from '../src/types.ts';

const RATE = 8000;
/** Quiet room noise (never exactly zero), with stretches of exact zeros. */
function recording(seconds: number, zeros: [number, number][]): Float32Array {
  const s = new Float32Array(seconds * RATE);
  for (let i = 0; i < s.length; i++) s[i] = (i % 2 ? 1 : -1) * 0.0005;
  for (const [a, b] of zeros) s.fill(0, a * RATE, b * RATE);
  return s;
}

describe('findLostAudio', () => {
  it('finds stretches of exact silence and ignores short ones', () => {
    const spans = findLostAudio(recording(10, [[1, 3], [5, 5.2], [9, 10]]), RATE);
    expect(spans).toEqual([{ startMs: 1000, endMs: 3000 }, { startMs: 9000, endMs: 10000 }]);
    expect(lostMs(spans)).toBe(3000);
  });

  it('finds nothing in a quiet but working microphone', () => {
    expect(findLostAudio(recording(5, []), RATE)).toEqual([]);
  });
});

describe('parseLostAudio', () => {
  it('keeps well-formed spans and refuses anything else', () => {
    expect(parseLostAudio([{ startMs: 10.4, endMs: 900 }])).toEqual([{ startMs: 10, endMs: 900 }]);
    expect(parseLostAudio([{ startMs: 900, endMs: 10 }])).toBeNull();
    expect(parseLostAudio('x')).toBeNull();
  });
});

describe('normalize', () => {
  it('raises a quiet recording, by at most the cap', () => {
    expect(Math.max(...normalize(new Float32Array([0.1, -0.3])))).toBeCloseTo(0.3);
    expect(normalize(new Float32Array([0.3, -0.9]))[1]).toBeCloseTo(-0.9);
    expect(normalize(new Float32Array([0.001]))[0]).toBeCloseTo(0.03);
  });
});

describe('measures with lost audio', () => {
  const words: Word[] = [
    { text: 'one', startMs: 13_000, endMs: 13_400 },
    { text: 'two', startMs: 13_500, endMs: 13_900 },
    { text: 'three', startMs: 20_000, endMs: 20_400 },
  ];
  const answer = { transcript: 'one two three', words, answerLengthMs: 8000, timeToStartMs: 13_000 };

  it('flags a slow start and a long pause when nothing was lost', () => {
    const m = measureAnswer(answer);
    expect(m.flags.slowStart).toBe(true);
    expect(m.flags.longPause).toBe(true);
    expect(m.lostAudioMs).toBeUndefined();
  });

  it('puts neither on the candidate when the voice was lost there', () => {
    const m = measureAnswer({ ...answer, lostAudio: [{ startMs: 900, endMs: 9000 }, { startMs: 15_000, endMs: 18_000 }] });
    expect(m.flags.slowStart).toBe(false);
    expect(m.flags.longPause).toBe(false);
    expect(m.pauses).toEqual([]);
    expect(m.lostAudioMs).toBe(11_100);
  });
});
