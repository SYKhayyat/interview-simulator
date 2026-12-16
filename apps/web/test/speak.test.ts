import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { speak, stopSpeaking } from '../src/lib/media.ts';

const pause = vi.fn();
beforeEach(() => {
  vi.useFakeTimers();
  pause.mockReset();
  // A voice whose request never answers.
  vi.stubGlobal('Audio', class { play() { return new Promise(() => {}); } pause = pause; });
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

it('reports a voice that hangs as failed, so the question is shown in writing', async () => {
  const said = speak('Hi', { serverUrl: '/x' });
  await vi.advanceTimersByTimeAsync(5000);
  expect(await said).toEqual({ ok: false });
  expect(pause).toHaveBeenCalled();
});

it('counts a question we cut short as asked', async () => {
  const said = speak('Hi', { serverUrl: '/x' });
  stopSpeaking();
  expect(await said).toEqual({ ok: true });
});

it('says it has started only once the sound is heard', async () => {
  let el!: { onplaying: () => void; onended: () => void };
  vi.stubGlobal('Audio', class { constructor() { el = this as never; } play() { return Promise.resolve(); } pause = pause; });
  const onStart = vi.fn();
  const said = speak('Hi', { serverUrl: '/x', onStart });
  expect(onStart).not.toHaveBeenCalled();
  el.onplaying();
  el.onplaying(); // again after a stall
  expect(onStart).toHaveBeenCalledTimes(1);
  el.onended();
  expect(await said).toEqual({ ok: true });
});
