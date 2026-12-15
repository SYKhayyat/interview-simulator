import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  lost: [] as { startMs: number; endMs: number }[],
  speak: vi.fn(), answer: vi.fn(), view: vi.fn(), numbers: vi.fn(), event: vi.fn(),
}));

vi.mock('../src/api.ts', () => {
  class ApiError extends Error {
    constructor(readonly status: number, readonly code: string, message: string) { super(message); }
  }
  return { ApiError, api: { answer: h.answer, view: h.view, answerNumbers: h.numbers, event: h.event, ttsUrl: (t: string) => t } };
});
vi.mock('../src/lib/media.ts', () => ({
  decodeRecording: async () => ({}), lostAudioOf: () => h.lost, pitchOf: () => 'pitch',
  microphone: async () => ({}), speak: h.speak, stopSpeaking: () => {},
  MicError: class extends Error {},
  LiveTranscript: class { start() { return false; } stop() {} },
  Recorder: class { elapsedMs = 1000; start() {} pause() {} resume() {} cancel() {} async stop() { return { blob: new Blob(['x']), ms: 1000 }; } },
}));

import { ApiError } from '../src/api.ts';
import { InterviewController } from '../src/interview/controller.ts';

const interview = { id: 'i', mode: 'interview', status: 'in_progress' } as never;
const turn = (id: string) => ({ id, prompt: `Question ${id}` }) as never;
const make = () => new InterviewController(interview, turn('t1'), 0, {
  config: { serverTts: false, sttKeepsFillers: true, maxAnswerMs: 180_000, warnAtMs: 150_000 }, liveTranscript: false,
});
const span = { startMs: 0, endMs: 3000 };
const flush = () => vi.advanceTimersByTimeAsync(10);

describe('InterviewController', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    h.lost = [];
    for (const f of [h.answer, h.view, h.numbers, h.event]) f.mockReset();
    h.numbers.mockResolvedValue(true);
    h.speak.mockReset().mockResolvedValue({ ok: true });
  });
  afterEach(() => { vi.useRealTimers(); });

  it('finishes only once the lost audio of the last answer is stored', async () => {
    h.lost = [span];
    let stored!: (ok: boolean) => void;
    h.numbers.mockReturnValueOnce(new Promise<boolean>((r) => { stored = r; }));
    h.answer.mockResolvedValue({ interview, next: null });
    const c = make();
    await c.ask();
    void c.done();
    await flush();
    expect(h.numbers.mock.calls).toEqual([['i', 't1', { lostAudio: [span] }]]);
    expect(c.state.phase).toBe('uploading');
    stored(true);
    await flush();
    expect(c.state.phase).toBe('finished');
    expect(h.numbers).toHaveBeenLastCalledWith('i', 't1', { pitch: 'pitch' });
  });

  it('reads out the closing reply before it finishes, and an early end stops it', async () => {
    h.answer.mockResolvedValue({ interview, next: null, answered: { reply: 'It depends.' } });
    for (const endEarly of [false, true]) {
      const c = make();
      await c.ask();
      let spoken!: (r: { ok: boolean }) => void;
      h.speak.mockImplementation((text: string) => (text === 'It depends.' ? new Promise((r) => { spoken = r; }) : Promise.resolve({ ok: true })));
      void c.done();
      await flush();
      expect(h.speak).toHaveBeenLastCalledWith('It depends.', {});
      expect(c.state).toMatchObject({ phase: 'speaking', reply: 'It depends.', answered: 1 });
      if (endEarly) c.dispose();
      spoken({ ok: true });
      await flush();
      expect(c.state.phase).toBe(endEarly ? 'speaking' : 'finished');
      expect(c.state.answered).toBe(1);
    }
  });

  it('does not wait for ever for lost audio that cannot be stored', async () => {
    h.lost = [span];
    h.numbers.mockReturnValue(new Promise(() => {}));
    h.answer.mockResolvedValue({ interview, next: null });
    const c = make();
    await c.ask();
    void c.done();
    await vi.advanceTimersByTimeAsync(3100);
    expect(c.state.phase).toBe('finished');
  });

  it('drops the notice about the last answer when the next question starts', async () => {
    h.answer.mockResolvedValue({ interview, next: turn('t2') });
    const c = make();
    await c.ask();
    void c.done(true);
    expect(c.state.notice).toContain('Time is up');
    await flush();
    expect(c.state.turn.id).toBe('t2');
    expect(c.state.notice).toBeNull();
    c.dispose();
  });

  it('says so when the last answer lost sound, even after a time limit', async () => {
    h.lost = [span];
    h.answer.mockResolvedValue({ interview, next: turn('t2') });
    const c = make();
    await c.ask();
    void c.done(true);
    await flush();
    expect(c.state.notice).toContain('did not record');
    c.dispose();
  });

  it('still sends the numbers when the reply to a stored answer was lost', async () => {
    h.lost = [span];
    h.answer.mockRejectedValueOnce(new ApiError(0, 'network', 'down')).mockRejectedValueOnce(new ApiError(409, 'conflict', 'answered'));
    h.view.mockResolvedValue({ interview, turns: [{ id: 't1', answer: {} }, { id: 't2', prompt: 'Two', answer: null }] });
    const c = make();
    await c.ask();
    void c.done();
    await vi.advanceTimersByTimeAsync(2000);
    expect(c.state.turn.id).toBe('t2');
    expect(h.numbers.mock.calls[0]).toEqual(['i', 't1', { lostAudio: [span] }]);
    c.dispose();
  });
});
