import { describe, expect, it } from 'vitest';
import { analyzeProsody, pitchRangeOfTrack, trackPitch } from '../src/index.ts';

const RATE = 8000;
/** A tone whose pitch can change over time. */
function tone(seconds: number, hz: (t: number) => number): Float32Array {
  const out = new Float32Array(seconds * RATE);
  let phase = 0;
  for (let i = 0; i < out.length; i++) {
    phase += (2 * Math.PI * hz(i / RATE)) / RATE;
    out[i] = 0.3 * Math.sin(phase);
  }
  return out;
}
const words = Array.from({ length: 10 }, (_, i) => ({ text: `w${i}`, startMs: i * 400, endMs: i * 400 + 380 }));

describe('pitch', () => {
  it('finds the pitch of a tone', () => {
    for (const hz of [90, 150, 300]) {
      const voiced = trackPitch(tone(1, () => hz), RATE).filter((f) => f.hz !== null);
      expect(voiced.length).toBeGreaterThan(40);
      for (const f of voiced) expect(f.hz!).toBeCloseTo(hz, 0);
    }
  });

  it('hears nothing in silence', () => {
    expect(trackPitch(new Float32Array(RATE), RATE).every((f) => f.hz === null)).toBe(true);
  });

  it('tells a flat voice from a moving one', () => {
    const flat = analyzeProsody(trackPitch(tone(4, () => 120), RATE), words)!;
    const lively = analyzeProsody(trackPitch(tone(4, (t) => 120 + 30 * Math.sin(t * 6)), RATE), words)!;
    expect(flat.pitchRange!).toBeLessThan(0.5);
    expect(lively.pitchRange!).toBeGreaterThan(5);
    expect(flat.phrases[0]!.wpm).toBeGreaterThan(130);
  });

  it('says nothing without word timings', () => {
    expect(analyzeProsody(trackPitch(tone(2, () => 120), RATE), [])).toBeNull();
  });
});

describe('pitch range without a transcript (the voice warm-up)', () => {
  const track = (hz: (i: number) => number, frames = 200) => ({ stepMs: 20, hz: Array.from({ length: frames }, (_, i) => Math.round(hz(i))) });

  it('reads a flat voice as flat and a moving one as moving', () => {
    const flat = pitchRangeOfTrack(track(() => 150))!;
    expect(flat).toBeLessThan(1.5);
    // Four phrases of a rising and falling tone, with a breath between them.
    const moving = pitchRangeOfTrack(track((i) => (Math.floor(i / 40) % 2 === 0 ? 120 + (i % 40) * 2 : 0)))!;
    expect(moving).toBeGreaterThan(flat);
  });

  it('says nothing without enough voice', () => {
    expect(pitchRangeOfTrack(track(() => 0))).toBeNull();
    expect(pitchRangeOfTrack({ stepMs: 20, hz: [150, 0, 0, 160] })).toBeNull();
    expect(pitchRangeOfTrack(null)).toBeNull();
  });
});
