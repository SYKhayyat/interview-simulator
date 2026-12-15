import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  lost: [] as { startMs: number; endMs: number }[],
  answer: vi.fn(), view: vi.fn(), numbers: vi.fn(), event: vi.fn(),
}));

vi.mock('../src/api.ts', () => {
  class ApiError extends Error {
    constructor(readonly status: number, readonly code: string, message: string) { super(message); }
  }
  return { ApiError, api: { answer: h.answer, view: h.view, answerNumbers: h.numbers, event: h.event, ttsUrl: (t: string) => t } };
});
vi.mock('../src/lib/media.ts', () => ({
  decodeRecording: async () => ({}), lostAudioOf: () => h.lost, pitchOf: () => 'pitch',
  microphone: async () => ({}), speak: async () => ({ ok: true }), stopSpeaking: () => {},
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

describe('the question on screen', () => {
  const config = { serverTts: false, sttKeepsFillers: true, maxAnswerMs: 180_000, warnAtMs: 150_000 };
  const open = (mode: string, questionText?: boolean) =>
    new InterviewController({ ...(interview as object), mode } as never, turn('t1'), 0, { config, liveTranscript: false, questionText });
  beforeEach(() => { vi.useFakeTimers(); h.lost = []; h.numbers.mockResolvedValue(true); });
  afterEach(() => { vi.useRealTimers(); });

  it('is written in practice and never in an interview', async () => {
    const practice = open('practice');
    const real = open('interview', true);
    await practice.ask();
    await real.ask();
    real.revealQuestion();
    expect(practice.state.showQuestion).toBe(true);
    expect(real.state.showQuestion).toBe(false);
    practice.dispose();
    real.dispose();
  });

  it('stays hidden when turned off, can be shown, and is hidden again for the next one', async () => {
    h.answer.mockResolvedValue({ interview: { ...(interview as object), mode: 'practice' }, next: turn('t2') });
    const c = open('practice', false);
    expect(c.state.showQuestion).toBe(false);
    await c.ask();
    expect(c.state.showQuestion).toBe(false);
    c.revealQuestion();
    expect(c.state.showQuestion).toBe(true);
    void c.done();
    await flush();
    expect(c.state.turn.id).toBe('t2');
    expect(c.state.showQuestion).toBe(false);
    c.dispose();
  });
});
