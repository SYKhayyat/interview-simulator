import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  lost: [] as { startMs: number; endMs: number }[],
  speak: vi.fn(), stopSpeaking: vi.fn(), prepareVoice: vi.fn(), answer: vi.fn(), answerTyped: vi.fn(), view: vi.fn(), numbers: vi.fn(), event: vi.fn(), microphone: vi.fn(),
  /** Recorded time the recorder reports; a test moves it on. */
  recElapsed: 1000,
  /** What the recorder was told to do, in order. */
  recCalls: [] as string[],
  /** The recording ends by itself, as when a call takes the microphone. */
  loseMic: () => {},
}));

vi.mock('../src/api.ts', () => {
  class ApiError extends Error {
    constructor(readonly status: number, readonly code: string, message: string) { super(message); }
  }
  return { ApiError, api: { answer: h.answer, answerTyped: h.answerTyped, view: h.view, answerNumbers: h.numbers, event: h.event, ttsUrl: (t: string) => t } };
});
vi.mock('../src/lib/media.ts', () => ({
  decodeRecording: async () => ({}), lostAudioOf: () => h.lost, pitchOf: () => 'pitch',
  microphone: h.microphone, speak: h.speak, stopSpeaking: h.stopSpeaking, prepareVoice: h.prepareVoice,
  MicError: class extends Error {},
  LiveTranscript: class { start() { return false; } stop() {} },
  Recorder: class {
    get elapsedMs() { return h.recElapsed; }
    start(_s: unknown, onLost: () => void) { h.recCalls.push('start'); h.loseMic = onLost; }
    pause() { h.recCalls.push('pause'); }
    resume() { h.recCalls.push('resume'); }
    cancel() {}
    async stop() { h.recCalls.push('stop'); return { blob: new Blob(['x']), ms: h.recElapsed }; }
  },
}));

import { silence } from '@isim/core';
import { api, ApiError } from '../src/api.ts';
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
/** A voice whose sound and end are moved by the test. */
const voice = () => {
  const v = { start: () => {}, end: (_ok = true) => {} };
  h.speak.mockImplementationOnce((_text: string, opts: { onStart: () => void }) => new Promise((r) => {
    v.start = opts.onStart;
    v.end = (ok = true) => r({ ok });
  }));
  return v;
};

describe('InterviewController', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    h.lost = [];
    for (const f of [h.answer, h.answerTyped, h.view, h.numbers, h.event, h.speak, h.microphone]) f.mockReset();
    h.microphone.mockResolvedValue({});
    h.numbers.mockResolvedValue(true);
    h.recElapsed = 1000;
    h.recCalls = [];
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

  it('keeps the answer being saved when the interview is ended while the interviewer thinks', async () => {
    const end = vi.fn().mockResolvedValue({ interview: { id: 'i', status: 'ended_early' } });
    (api as unknown as { end: unknown }).end = end;
    let reply!: (r: unknown) => void;
    h.answer.mockReturnValueOnce(new Promise((r) => { reply = r; }));
    const c = make();
    await c.ask();
    void c.done();
    await flush();
    await c.end();
    expect(end).not.toHaveBeenCalled();
    reply({ interview, next: turn('t2') });
    await flush();
    expect(end).toHaveBeenCalledWith('i');
    expect(c.state).toMatchObject({ phase: 'finished', answered: 1 });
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
      expect(h.speak).toHaveBeenLastCalledWith('It depends.', { onStart: expect.any(Function) });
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

  // A check-in has to pause for real: nothing may be recorded behind the panel.
  describe('check-in', () => {
    const practice = { id: 'i', mode: 'practice', status: 'in_progress' } as never;
    const makePractice = () => new InterviewController(practice, turn('t1'), 1, {
      config: { serverTts: false, sttKeepsFillers: true, maxAnswerMs: 180_000, warnAtMs: 150_000 }, liveTranscript: false,
    });
    const events = () => h.event.mock.calls.map((c) => c[1]);

    it('opened while the question is read out, it never starts the recorder, and the question is asked once more on return', async () => {
      const done: ((r: { ok: boolean }) => void)[] = [];
      h.speak.mockImplementation(() => new Promise((r) => { done.push(r); }));
      const c = makePractice();
      void c.ask();
      c.checkIn();
      done[0]!({ ok: false }); // the voice was cut off
      await flush();
      expect(h.recCalls).toEqual([]);
      expect(events()).not.toContain('tts_error');
      expect(c.state).toMatchObject({ phase: 'speaking', checkingIn: true, notice: null });
      c.backToInterview();
      expect(done).toHaveLength(2);
      done[1]!({ ok: true });
      await flush();
      expect(h.recCalls).toEqual(['start']);
      expect(c.state).toMatchObject({ phase: 'listening', checkingIn: false, paused: false });
      c.dispose();
    });

    it('come back before the old voice has settled, and there is still only one recording', async () => {
      const done: ((r: { ok: boolean }) => void)[] = [];
      h.speak.mockImplementation(() => new Promise((r) => { done.push(r); }));
      const c = makePractice();
      void c.ask();
      c.checkIn();
      c.backToInterview();
      for (const d of done) d({ ok: true });
      await flush();
      expect(h.recCalls).toEqual(['start']);
      c.dispose();
    });

    it('opened mid-answer, it pauses the answer and carries on with it', async () => {
      const c = makePractice();
      await c.ask();
      c.checkIn();
      expect(c.state).toMatchObject({ paused: true, checkingIn: true });
      c.backToInterview();
      expect(c.state).toMatchObject({ paused: false, checkingIn: false });
      expect(h.recCalls).toEqual(['start', 'pause', 'resume']);
      c.dispose();
    });

    it('leaves an answer the person had paused themselves on hold', async () => {
      const c = makePractice();
      await c.ask();
      c.pause();
      c.checkIn();
      c.backToInterview();
      expect(c.state.paused).toBe(true);
      expect(h.recCalls).toEqual(['start', 'pause']);
      c.dispose();
    });

    it('tells the server the person is still here, also when the question was cut off', async () => {
      h.speak.mockReturnValueOnce(new Promise(() => {}));
      const c = makePractice();
      void c.ask();
      c.checkIn();
      await vi.advanceTimersByTimeAsync(5 * 60_000 + 10);
      expect(h.event).toHaveBeenCalledWith('i', 'answer_paused', 't1', { still: true });
      c.dispose();
    });
  });

  describe('on a phone', () => {
    const makePhone = (over: { mode?: string; pauseWhenAway?: boolean } = {}) =>
      new InterviewController({ id: 'i', mode: over.mode ?? 'practice', status: 'in_progress' } as never, turn('t1'), 0, {
        config: { serverTts: false, sttKeepsFillers: true, maxAnswerMs: 180_000, warnAtMs: 150_000 }, liveTranscript: false,
        pauseWhenAway: over.pauseWhenAway ?? true,
      });

    it('leaving the page pauses the answer, and coming back does not record until the person says so', async () => {
      const c = makePhone();
      await c.ask();
      c.setAway(true);
      expect(c.state).toMatchObject({ paused: true, pausedAway: true });
      c.setAway(false);
      expect(c.state).toMatchObject({ paused: true, pausedAway: true });
      expect(h.recCalls).toEqual(['start', 'pause']);
      c.resume();
      expect(c.state).toMatchObject({ paused: false, pausedAway: false });
      c.dispose();
    });

    it('pauses the answer at once when the page was left while the question was read out', async () => {
      const v = voice();
      const c = makePhone();
      const asked = c.ask();
      c.setAway(true);
      v.end();
      await asked;
      expect(h.recCalls).toEqual(['start', 'pause']);
      expect(c.state).toMatchObject({ phase: 'listening', paused: true, pausedAway: true });
      c.dispose();
    });

    it('does not pause in interview mode, on a computer, or over a pause of their own', async () => {
      for (const over of [{ mode: 'interview' }, { pauseWhenAway: false }]) {
        const c = makePhone(over);
        await c.ask();
        c.setAway(true);
        expect(c.state).toMatchObject({ paused: false, pausedAway: false });
        c.dispose();
      }
      const c = makePhone();
      await c.ask();
      c.pause();
      c.setAway(true);
      expect(c.state).toMatchObject({ paused: true, pausedAway: false });
      c.dispose();
    });

    it('says when the microphone is gone, holds the clock there, and still sends what was recorded', async () => {
      h.answer.mockResolvedValue({ interview, next: turn('t2') });
      const c = makePhone({ mode: 'interview' });
      await c.ask();
      h.recElapsed = 42_000;
      h.loseMic();
      expect(c.state).toMatchObject({ phase: 'listening', micLost: true, elapsedMs: 42_000 });
      // Past the limit: a recording that has ended is not sent off as "time is up".
      h.recElapsed = 999_000;
      await vi.advanceTimersByTimeAsync(1000);
      expect(c.state.elapsedMs).toBe(42_000);
      expect(h.answer).not.toHaveBeenCalled();
      void c.repeat();
      expect(c.state.repeatUsed).toBe(false);
      void c.done();
      await flush();
      expect(h.answer).toHaveBeenCalledTimes(1);
      expect(c.state).toMatchObject({ micLost: false });
      expect(c.state.turn.id).toBe('t2');
      c.dispose();
    });
  });

  it('keeps recording for a moment after Done, so the last word is not clipped', async () => {
    const c = new InterviewController(interview, turn('t1'), 0, {
      config: { serverTts: false, sttKeepsFillers: true, maxAnswerMs: 180_000, warnAtMs: 150_000 }, liveTranscript: false, doneTailMs: 600,
    });
    h.speak.mockResolvedValue({ ok: true });
    await c.ask();
    void c.done();
    void c.done();
    await vi.advanceTimersByTimeAsync(500);
    expect(h.recCalls).toEqual(['start']);
    await vi.advanceTimersByTimeAsync(200);
    expect(h.recCalls).toEqual(['start', 'stop']);
    c.dispose();
  });

  // The sound wave is the interviewer's voice and nothing else. While the answer is being
  // recorded there is no voice, and no wave: waiting for someone to speak is not a sound.
  it('has the voice playing from the first sound of the question, not from when it is asked for', async () => {
    const v = voice();
    const c = make();
    const asked = c.ask();
    expect(c.state.phase).toBe('speaking');
    expect(c.state.voicePlaying).toBe(false); // still being fetched: no wave yet
    v.start();
    expect(c.state.voicePlaying).toBe(true);
    v.end();
    await asked;
    expect(c.state.phase).toBe('listening');
    expect(c.state.voicePlaying).toBe(false);
    c.dispose();
  });

  it('has no voice playing when the question could not be read aloud', async () => {
    h.speak.mockResolvedValue({ ok: false });
    const c = make();
    const heard: boolean[] = [];
    c.subscribe((s) => heard.push(s.voicePlaying));
    await c.ask();
    expect(c.state.showQuestion).toBe(true);
    expect(heard).not.toContain(true);
    c.dispose();
  });

  it('has the voice playing for the closing reply, even when the last question could not be read aloud', async () => {
    h.speak.mockResolvedValueOnce({ ok: false });
    h.answer.mockResolvedValue({ interview, next: null, answered: { reply: 'We are a team of six.' } });
    const c = make();
    await c.ask();
    const v = voice();
    void c.done();
    await flush();
    expect(c.state.reply).toBe('We are a team of six.');
    v.start();
    expect(c.state.voicePlaying).toBe(true);
    c.dispose();
  });

  it('has the voice playing while a question is read again, and not once the interview is ended', async () => {
    const c = make();
    await c.ask();
    const v = voice();
    void c.repeat();
    v.start();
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

describe('the acknowledgement in a long wait', () => {
  /** Every clip played, in order, with a way to end it. */
  let clips: { src: string; end: () => void }[] = [];
  const discard = vi.fn();
  const practice = { ...(interview as object), mode: 'practice' } as never;
  const open = (answered = 0) => new InterviewController(practice, turn('t1'), answered, {
    config: { serverTts: true, sttKeepsFillers: true, maxAnswerMs: 180_000, warnAtMs: 150_000 }, liveTranscript: false,
  });
  const spoken = () => h.speak.mock.calls.map((c) => c[0]);
  beforeEach(() => {
    vi.useFakeTimers();
    clips = [];
    vi.stubGlobal('Audio', class {
      onended = () => {};
      constructor(readonly src: string) {}
      play() { clips.push({ src: this.src, end: () => this.onended() }); return Promise.resolve(); }
      pause() {}
    });
    for (const f of [h.answer, h.event, h.speak, h.prepareVoice, discard]) f.mockReset();
    h.speak.mockResolvedValue({ ok: true });
    h.stopSpeaking.mockImplementation(silence); // the clip holds the real voice channel
    h.prepareVoice.mockImplementation(() => ({ el: {}, discard }));
    h.answer.mockResolvedValue({ interview: practice, next: turn('t2') });
  });
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); h.stopSpeaking.mockReset(); });

  it('is not said when the next question is ready soon: it would only hold it up', async () => {
    const c = open();
    await c.ask();
    void c.done();
    await flush();
    expect(spoken()).toEqual(['Question t1', 'Question t2']);
    await vi.advanceTimersByTimeAsync(3000);
    expect(clips).toHaveLength(0);
    c.dispose();
  });

  /** Done, and a wait long enough for the clip; the next question arrives while it is said. */
  const overlap = async () => {
    let reply!: (v: unknown) => void;
    h.answer.mockReturnValue(new Promise((r) => { reply = r; }));
    const c = open();
    await c.ask();
    void c.done();
    await vi.advanceTimersByTimeAsync(2600);
    expect(clips.map((x) => x.src)).toEqual(['/fillers/mm-hmm.mp3']);
    reply({ interview: practice, next: turn('t2') });
    await flush();
    expect(h.prepareVoice).toHaveBeenCalledWith('Question t2'); // fetched during the clip, not after it
    expect(spoken()).toEqual(['Question t1']); // not over the clip
    return c;
  };

  it('is followed directly by the question', async () => {
    const c = await overlap();
    clips[0]!.end();
    await flush();
    expect(spoken()).toEqual(['Question t1', 'Question t2']);
    c.dispose();
  });

  it('never keeps the question from being asked when the clip does not say it ended', async () => {
    const c = await overlap();
    await vi.advanceTimersByTimeAsync(3100);
    expect(spoken()).toEqual(['Question t1', 'Question t2']);
    c.dispose();
  });

  it.each(['skip', 'end'] as const)('%s during the clip leaves the question unspoken', async (stop) => {
    const c = await overlap();
    if (stop === 'skip') c.skipSpeaking(); else void c.end();
    await vi.advanceTimersByTimeAsync(3100);
    expect(spoken()).toEqual(['Question t1']);
    expect(discard).toHaveBeenCalled();
    if (stop === 'skip') expect(c.state.phase).toBe('listening');
    c.dispose();
  });
});

describe('Typed answers (AI Grader)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    for (const f of [h.answer, h.answerTyped, h.view, h.numbers, h.event, h.speak, h.microphone]) f.mockReset();
    h.speak.mockResolvedValue({ ok: true });
  });
  afterEach(() => { vi.useRealTimers(); });

  it('asks for no microphone, sends the typed text, and advances to the next question', async () => {
    const typedInterview = { id: 'i', mode: 'interview', status: 'in_progress', questions: 2 } as never;
    const c = new InterviewController(typedInterview, turn('t1'), 0, {
      config: { serverTts: false, sttKeepsFillers: true, maxAnswerMs: 600_000, warnAtMs: 570_000 }, liveTranscript: false, typedAnswers: true,
    });
    await c.ask();
    expect(c.state.phase).toBe('listening');
    expect(c.state.typed).toBe(true);
    expect(c.state.showQuestion).toBe(true);
    expect(h.microphone).not.toHaveBeenCalled();
    c.setTypedText('I led the migration and cut costs by 30 percent.');
    h.answerTyped.mockResolvedValue({ interview: typedInterview, answered: { transcript: 'x' }, next: turn('t2'), hint: null });
    void c.done();
    await flush();
    expect(h.answerTyped).toHaveBeenCalledWith('i', expect.objectContaining({ turnId: 't1', text: 'I led the migration and cut costs by 30 percent.' }));
    expect(h.answer).not.toHaveBeenCalled();
    expect(c.state.turn.id).toBe('t2');
    expect(c.state.phase).toBe('listening');
    c.dispose();
  });

  it('finishes without any recording and keeps a typed answer sent on ending early', async () => {
    const typedInterview = { id: 'i', mode: 'practice', status: 'in_progress', questions: 2 } as never;
    const c = new InterviewController(typedInterview, turn('t1'), 0, {
      config: { serverTts: false, sttKeepsFillers: true, maxAnswerMs: 600_000, warnAtMs: 570_000 }, liveTranscript: false, typedAnswers: true,
    });
    await c.ask();
    c.setTypedText('My typed answer kept on end.');
    h.answerTyped.mockResolvedValue({ interview: { ...typedInterview, status: 'ended_early' }, answered: { transcript: 'x' }, next: null });
    await c.end();
    await flush();
    expect(h.answerTyped).toHaveBeenCalledWith('i', expect.objectContaining({ text: 'My typed answer kept on end.', ending: true }));
    expect(c.state.phase).toBe('finished');
    expect(h.microphone).not.toHaveBeenCalled();
    c.dispose();
  });
});
