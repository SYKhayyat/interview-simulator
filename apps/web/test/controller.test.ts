import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  lost: [] as { startMs: number; endMs: number }[],
  answer: vi.fn(), view: vi.fn(), numbers: vi.fn(), event: vi.fn(),
  /** Recorded time the recorder reports; a test moves it on. */
  recElapsed: 1000,
  /** What the controller hears from the microphone, when a test wants to drive it. */
  level: null as null | ((level: number) => void),
  /** What the recorder was told to do, in order. */
  recCalls: [] as string[],
  speak: async (): Promise<{ ok: boolean }> => ({ ok: true }),
}));

vi.mock('../src/api.ts', () => {
  class ApiError extends Error {
    constructor(readonly status: number, readonly code: string, message: string) { super(message); }
  }
  return { ApiError, api: { answer: h.answer, view: h.view, answerNumbers: h.numbers, event: h.event, ttsUrl: (t: string) => t } };
});
vi.mock('../src/lib/media.ts', () => ({
  decodeRecording: async () => ({}), lostAudioOf: () => h.lost, pitchOf: () => 'pitch',
  microphone: async () => ({}), speak: () => h.speak(), stopSpeaking: () => {},
  MicError: class extends Error {},
  LiveTranscript: class { start() { return false; } stop() {} },
  levelMeter: (_s: unknown, cb: (level: number) => void) => { h.level = cb; return () => { h.level = null; }; },
  Recorder: class {
    get elapsedMs() { return h.recElapsed; }
    start() { h.recCalls.push('start'); }
    pause() { h.recCalls.push('pause'); }
    resume() { h.recCalls.push('resume'); }
    cancel() {}
    async stop() { h.recCalls.push('stop'); return { blob: new Blob(['x']), ms: h.recElapsed }; }
  },
}));

import { ApiError } from '../src/api.ts';
import { InterviewController } from '../src/interview/controller.ts';

const interview = { id: 'i', mode: 'interview', status: 'in_progress' } as never;
const turn = (id: string) => ({ id, prompt: `Question ${id}` }) as never;
const make = () => new InterviewController(interview, turn('t1'), 0, {
  config: { serverTts: false, sttKeepsFillers: true, maxAnswerMs: 180_000, warnAtMs: 150_000 }, liveTranscript: false,
});

const oneWayInterview = { id: 'i', mode: 'practice', format: 'one_way', status: 'in_progress', questions: 2 } as never;
const oneWayTurn = (askedAt = new Date().toISOString()) => ({ id: 't1', prompt: 'Question', kind: 'question', mainIndex: 0, askedAt }) as never;
const makeOneWay = (askedAt?: string, resumed = false) => new InterviewController(oneWayInterview, oneWayTurn(askedAt), 0, {
  config: { serverTts: false, sttKeepsFillers: true, maxAnswerMs: 600_000, warnAtMs: 570_000 }, liveTranscript: false, resumed,
});
const span = { startMs: 0, endMs: 3000 };
const flush = () => vi.advanceTimersByTimeAsync(10);

describe('InterviewController', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    h.lost = [];
    for (const f of [h.answer, h.view, h.numbers, h.event]) f.mockReset();
    h.numbers.mockResolvedValue(true);
    h.recElapsed = 1000;
    h.recCalls = [];
    h.speak = async () => ({ ok: true });
    h.level = null;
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

  /** A follow-up in the given mode, with plenty of room before the 10-minute stop. */
  const longAnswer = (mode: 'practice' | 'interview', nudge = true) => new InterviewController(
    { ...(interview as unknown as Record<string, unknown>), mode, format: 'standard', questions: 2 } as never,
    { id: 't1', prompt: 'Question', kind: 'follow_up', mainIndex: 0, askedAt: new Date().toISOString() } as never,
    0,
    { config: { serverTts: false, sttKeepsFillers: true, maxAnswerMs: 600_000, warnAtMs: 570_000 }, liveTranscript: false, nudge },
  );

  it('cuts in once on a long practice answer, in a gap, and keeps our voice out of the answer', async () => {
    const c = longAnswer('practice');
    h.answer.mockReturnValue(new Promise(() => {}));
    await c.ask();
    // A minute into a follow-up, past its 1.5 x 90 s, but still talking.
    h.recElapsed = 140_000;
    await vi.advanceTimersByTimeAsync(400);
    expect(h.recCalls).toEqual(['start']);
    expect(h.event.mock.calls.some(([, type]) => type === 'nudge')).toBe(false);
    // The microphone goes quiet for the gap the rule asks for: now it may cut in.
    for (let i = 0; i < 5; i++) h.level?.(0);
    await vi.advanceTimersByTimeAsync(400);
    expect(h.event.mock.calls.some(([, type]) => type === 'nudge')).toBe(true);
    // The recorder is paused while the line plays, so nothing the interviewer says is recorded.
    expect(h.recCalls).toEqual(['start', 'pause', 'resume']);
    expect(c.state.nudgeAtMs).toBe(140_000);
    // It does not cut in a second time on the same answer.
    h.recElapsed = 400_000;
    for (let i = 0; i < 5; i++) h.level?.(0);
    await vi.advanceTimersByTimeAsync(400);
    expect(h.event.mock.calls.filter(([, type]) => type === 'nudge')).toHaveLength(1);
    // The answer says why it stopped there; the times sent are the recording's, with our line left out.
    void c.done();
    await flush();
    expect(h.answer.mock.calls[0]![1]).toMatchObject({ recordingMs: 400_000, nudged: { atMs: 140_000 } });
    c.dispose();
  });

  it('does not let Pause or Done restart the recording while the interviewer cuts in', async () => {
    const c = longAnswer('practice');
    await c.ask();
    let spoken!: () => void;
    h.speak = () => new Promise((r) => { spoken = () => r({ ok: true }); });
    h.recElapsed = 140_000;
    for (let i = 0; i < 5; i++) h.level?.(0);
    await vi.advanceTimersByTimeAsync(400);
    expect(c.state.repeating).toBe(true);
    c.pause();
    c.resume();
    void c.done();
    expect(h.recCalls).toEqual(['start', 'pause']);
    expect(c.state).toMatchObject({ phase: 'listening', paused: false });
    spoken();
    await flush();
    expect(h.recCalls).toEqual(['start', 'pause', 'resume']);
    expect(c.state.repeating).toBe(false);
    c.dispose();
  });

  it('never cuts in during an interview-mode answer', async () => {
    const c = longAnswer('interview');
    await c.ask();
    h.recElapsed = 400_000;
    for (let i = 0; i < 5; i++) h.level?.(0);
    await vi.advanceTimersByTimeAsync(400);
    expect(h.recCalls).toEqual(['start']);
    expect(h.event.mock.calls.some(([, type]) => type === 'nudge')).toBe(false);
    c.dispose();
  });

  it('never cuts in during a one-way take, and stays quiet when the person turned it off', async () => {
    h.recElapsed = 0;
    const oneWay = makeOneWay();
    await start(oneWay);
    await vi.advanceTimersByTimeAsync(31_000);
    expect(oneWay.state.phase).toBe('listening');
    h.recElapsed = 100_000; // past the follow-up nudge point, inside the 2-minute take
    for (let i = 0; i < 5; i++) h.level?.(0);
    await vi.advanceTimersByTimeAsync(400);
    expect(h.event.mock.calls.some(([, type]) => type === 'nudge')).toBe(false);
    oneWay.dispose();

    const off = longAnswer('practice', false);
    await off.ask();
    h.recElapsed = 400_000;
    for (let i = 0; i < 5; i++) h.level?.(0);
    await vi.advanceTimersByTimeAsync(400);
    expect(h.event.mock.calls.some(([, type]) => type === 'nudge')).toBe(false);
    off.dispose();
  });

  /** The one-way ask() runs the whole countdown, so it is not awaited: the timers are what move it. */
  const start = async (c: InterviewController) => { void c.ask(); await vi.advanceTimersByTimeAsync(20); };

  it('one-way: starts the take early when the person is ready', async () => {
    h.recElapsed = 0;
    const c = makeOneWay();
    await start(c);
    c.startTake();
    await vi.advanceTimersByTimeAsync(300);
    expect(c.state.phase).toBe('listening');
    c.dispose();
  });

  it('one-way: shows the question, counts down 30 s of thinking, then starts the one take', async () => {
    h.recElapsed = 0;
    const c = makeOneWay();
    await start(c);
    expect(c.state.phase).toBe('thinking');
    expect(c.state.showQuestion).toBe(true);
    expect(Math.round(c.state.oneWay!.thinkingLeftMs / 1000)).toBe(30);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(c.state.phase).toBe('thinking');
    expect(Math.round(c.state.oneWay!.thinkingLeftMs / 1000)).toBe(20);
    await vi.advanceTimersByTimeAsync(21_000);
    expect(c.state.phase).toBe('listening');
    expect(c.state.oneWay!.thinkingLeftMs).toBe(0);
    expect(c.state.oneWay!.recordingLeftMs).toBeGreaterThan(118_000);
    c.dispose();
  });

  it('one-way: the take cannot be paused, and it is sent when the two minutes are up', async () => {
    h.recElapsed = 0;
    const c = makeOneWay();
    let stored!: (v: unknown) => void;
    h.answer.mockReturnValue(new Promise((r) => { stored = r; }));
    await start(c);
    await vi.advanceTimersByTimeAsync(31_000);
    expect(c.state.phase).toBe('listening');
    c.pause();
    expect(c.state.paused).toBe(false);
    // Two minutes of the take: the answer goes without anyone pressing Done.
    h.recElapsed = 120_000;
    await vi.advanceTimersByTimeAsync(300);
    expect(h.answer.mock.calls[0]![1]).toMatchObject({ timedOut: true, turnId: 't1' });
    expect(c.state.notice).toContain('Time is up for this answer (2:00)');
    stored({ interview: oneWayInterview, next: null });
    await flush();
    expect(c.state.phase).toBe('finished');
    c.dispose();
  });

  it('one-way: a page loaded again does not get a fresh countdown', async () => {
    // The question was asked 22 s ago; a reloaded page starts where the clock is, not at 30.
    const askedAt = new Date(Date.now() - 22_000).toISOString();
    const c = makeOneWay(askedAt, true);
    await start(c);
    expect(c.state.phase).toBe('thinking');
    expect(Math.round(c.state.oneWay!.thinkingLeftMs / 1000)).toBe(8);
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
