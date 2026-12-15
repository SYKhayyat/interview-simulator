import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  lost: [] as { startMs: number; endMs: number }[],
  answer: vi.fn(), view: vi.fn(), numbers: vi.fn(), event: vi.fn(), speak: vi.fn(),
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
    for (const f of [h.answer, h.view, h.numbers, h.event, h.speak]) f.mockReset();
    h.numbers.mockResolvedValue(true);
    h.speak.mockResolvedValue({ ok: true });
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

  // The sound wave is the interviewer's voice and nothing else. While the answer is being
  // recorded there is no voice, and no wave: waiting for someone to speak is not a sound.
  it('has the voice playing while the question is being asked, not while it listens', async () => {
    const c = make();
    const asked = c.ask();
    expect(c.state.voicePlaying).toBe(true);
    await asked;
    expect(c.state.phase).toBe('listening');
    expect(c.state.voicePlaying).toBe(false);
    c.dispose();
  });

  it('has no voice playing when the question could not be read aloud', async () => {
    h.speak.mockResolvedValue({ ok: false });
    const c = make();
    const asked = c.ask();
    expect(c.state.voicePlaying).toBe(true); // asked, and the voice was still to come
    await asked;
    expect(c.state.showQuestion).toBe(true);
    expect(c.state.voicePlaying).toBe(false);
    c.dispose();
  });

  it('lets the next question use the voice again after one that could not play', async () => {
    h.speak.mockResolvedValueOnce({ ok: false });
    h.answer.mockResolvedValue({ interview, next: turn('t2') });
    const c = make();
    await c.ask();
    const heard: boolean[] = [];
    c.subscribe((s) => { if (s.turn.id === 't2' && s.phase === 'speaking') heard.push(s.voicePlaying); });
    await c.done();
    await flush();
    expect(c.state.turn.id).toBe('t2');
    expect(heard.at(-1)).toBe(true);
    expect(c.state.voicePlaying).toBe(false);
    c.dispose();
  });

  it('has the voice playing while a question is read again, and not once the interview is ended', async () => {
    const c = make();
    await c.ask();
    h.speak.mockReturnValue(new Promise(() => {})); // still being read
    void c.repeat();
    expect(c.state.voicePlaying).toBe(true);
    void c.end();
    expect(c.state.voicePlaying).toBe(false);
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
