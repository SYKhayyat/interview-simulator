// Controller for one live interview. Plain TypeScript with a subscribe()
// interface: the view only renders `state` and calls the public methods.
//
//   speaking ──(question spoken)──▶ listening ──(Done)     ──▶ uploading
//      ▲                                ▲                            │
//      └───────────── next turn ────────┴── nothing heard (repeat) ──┤
//                                                                    ▼
//                                                  finished │ failed
//
// Practice mode can pause while listening. Interview mode cannot, and never
// shows the question; it can hear each question once more instead. Both hold
// the recording, so neither the wait nor the repeated question is in the answer.
import { api, ApiError, type ClientConfig, type Interview, type Turn } from '../api.ts';
import { Fillers } from '../lib/fillers.ts';
import { duration } from '../lib/format.ts';
import { decodeRecording, levelMeter, LiveTranscript, lostAudioOf, microphone, MicError, pitchOf, Recorder, speak, stopSpeaking } from '../lib/media.ts';
import { FILLER_TEXT, fillerFor, fillerForLongWait, type FillerKind } from '@isim/core';
import { ONE_WAY, oneWayClock, type OneWayClock } from '@isim/core/formats';
import { mayNudge, NUDGE_TEXT } from '@isim/core/nudge';
import { lostMs, type Span } from '@isim/core/lost-audio';

/** 'thinking' is the one-way format's countdown: the question is on screen, nothing is recorded yet. */
export type Phase = 'speaking' | 'thinking' | 'listening' | 'uploading' | 'finished' | 'failed';

export interface InterviewState {
  phase: Phase;
  interview: Interview;
  turn: Turn;
  /** Answers given so far (for the progress line). */
  answered: number;
  elapsedMs: number;
  warned: boolean;
  live: string;
  liveAvailable: boolean;
  /** The browser's speech recognition was tried and did not work. */
  liveFailed: boolean;
  /** Plain-words message shown above the controls (not an error by itself). */
  notice: string | null;
  error: string | null;
  confirmingEnd: boolean;
  /** The answer is on hold (practice mode). */
  paused: boolean;
  /** The question is being read again (interview mode, once per question). */
  repeating: boolean;
  repeatUsed: boolean;
  /** Whether the question's text is on screen. */
  showQuestion: boolean;
  /** The one-way format's clock: thinking, then the one take. Null in every other format. */
  oneWay: OneWayClock | null;
  /** Recorded time at which the interviewer cut in to ask for the result, if it has. */
  nudgeAtMs: number | null;
}

/** Said when the microphone went silent for a second or more of the last answer. */
function lostNotice(lost: Span[] | null): string | null {
  const ms = lostMs(lost);
  if (ms < 1000) return null;
  return `About ${Math.round(ms / 1000)} seconds of your last answer did not record: your microphone sent no sound at all. `
    + 'Your report will not count those gaps against you. If this happens again, check that the microphone is not muted and that its input volume is up in your system settings.';
}

/** While paused, tell the server we are still here (it reads 15 idle minutes as ended), for up to an hour. */
const PAUSE_PING_MS = 5 * 60_000;
const PAUSE_PINGS = 12;
/**
 * How long the next question may take before the interviewer makes a longer
 * sound of thinking. Past this the wait is long enough to want filling; before
 * it, a second sound would only talk over the question.
 */
const LONG_WAIT_MS = 2500;
/** How long the end of the interview waits for the last answer's lost audio to be stored. */
const LOST_AUDIO_WAIT_MS = 3000;

type Listener = (s: InterviewState) => void;

export interface ControllerDeps {
  config: ClientConfig;
  /** Off on phones: mobile browsers give the mic to one consumer at a time. */
  liveTranscript: boolean;
  /** This page picked up an interview someone else's page started (see oneWayAnchor). */
  resumed?: boolean;
  /** The off-track nudge, on by default; the person can turn it off on the setup screen. */
  nudge?: boolean;
  /** Practice mode writes each question on screen, unless this is false. */
  questionText?: boolean;
}

export class InterviewController {
  state: InterviewState;
  private listeners = new Set<Listener>();
  private recorder = new Recorder();
  private readonly fillers = new Fillers();
  /** Set while the wait for the next question is still running. */
  private longWait: ReturnType<typeof setTimeout> | null = null;
  private live: LiveTranscript;
  private timer: ReturnType<typeof setInterval> | null = null;
  private pausePing: ReturnType<typeof setInterval> | null = null;
  /** Microphone level, only to know when the answer has gone quiet enough to cut in on. */
  private meter: (() => void) | null = null;
  /** How long the microphone has been quiet, in milliseconds. */
  private quietMs = 0;
  /** One-way: the person chose to start the take early. */
  private thoughtEnough = false;
  /** Whether the interviewer has already cut in on this answer. */
  private nudged = false;
  /** Recorded time at which to next tell the server a long answer is still going. */
  private nextPingMs = PAUSE_PING_MS;
  /** Settles once the latest answer's lost audio is stored, or there was none. */
  private lostStored: Promise<void> = Promise.resolve();
  private disposed = false;
  /** Set by end(): replies to an answer still in flight must not move the screen on. */
  private ending = false;

  constructor(interview: Interview, turn: Turn, answered: number, private readonly deps: ControllerDeps) {
    this.state = {
      phase: 'speaking', interview, turn, answered, elapsedMs: 0, warned: false, live: '',
      liveAvailable: false, liveFailed: false, notice: null, error: null, confirmingEnd: false,
      paused: false, repeating: false, repeatUsed: false, showQuestion: interview.mode === 'practice' && (interview.format === 'one_way' || deps.questionText !== false), oneWay: null, nudgeAtMs: null,
    };
    this.live = new LiveTranscript((text) => this.set({ live: text }), () => this.set({ liveAvailable: false, liveFailed: true }));
    this.fillers.preload(deps.config.serverTts);
  }

  subscribe(fn: Listener): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private set(patch: Partial<InterviewState>): void {
    if (this.disposed) return;
    this.state = { ...this.state, ...patch };
    for (const l of this.listeners) l(this.state);
  }

  private event(type: string, data?: Record<string, unknown>): void {
    api.event(this.state.interview.id, type, this.state.turn.id, data);
  }

  private get practice(): boolean { return this.state.interview.mode === 'practice'; }

  /** The recorded-video format: a countdown to think, then one timed take (see @isim/core/formats). */
  private get oneWay(): boolean { return this.state.interview.format === 'one_way'; }

  /** How long an answer may run: the format's own limit where it has one. */
  private get answerLimitMs(): number { return this.oneWay ? ONE_WAY.answerMs : this.deps.config.maxAnswerMs; }

  /**
   * When this answer's thinking began. Written down on the first ask so a page
   * loaded again carries the clock on instead of starting it again: the one
   * thing a reload must not do is hand back thinking time. Without a stored
   * anchor, the question's own ask time is used, which is already in the past.
   */
  private oneWayAnchor(turnId: string): number {
    const key = `isim.oneway.${turnId}`;
    try {
      const stored = Number(sessionStorage.getItem(key));
      if (Number.isFinite(stored) && stored > 0) return stored;
    } catch { /* a private window may refuse storage; the fallbacks below still hold */ }
    // A page that did not ask this question itself (an interview resumed by
    // address) counts from when it was asked, never from now: a fresh 30
    // seconds there would be time the candidate has already had.
    const asked = Date.parse(this.state.turn.askedAt);
    const anchor = this.deps.resumed && Number.isFinite(asked) ? asked : Date.now();
    try { sessionStorage.setItem(key, String(anchor)); } catch { /* this visit only */ }
    return anchor;
  }

  private speakQuestion(): Promise<{ ok: boolean }> {
    const { prompt } = this.state.turn;
    return speak(prompt, this.deps.config.serverTts ? { serverUrl: api.ttsUrl(prompt) } : {});
  }

  /** Ask the current turn: show it (practice mode), speak it, then listen. */
  async ask(): Promise<void> {
    const { turn } = this.state;
    this.hush();
    this.set({ phase: 'speaking', elapsedMs: 0, warned: false, live: '', error: null, paused: false, repeating: false, repeatUsed: false, showQuestion: this.practice && (this.oneWay || this.deps.questionText !== false), oneWay: null, nudgeAtMs: null });
    this.event('question_shown');
    const { ok } = await this.speakQuestion();
    if (this.disposed || this.state.turn.id !== turn.id) return;
    // end() stops the voice, which resolves the wait above.
    if (this.ending) return;
    this.event(ok ? 'question_spoken' : 'tts_error');
    if (!ok) this.showUnspoken();
    // One-way: the question has been read out, so the clock to think starts here.
    if (this.oneWay) await this.think(turn.id);
    if (this.disposed || this.ending || this.state.turn.id !== turn.id) return;
    await this.listen();
  }

  /** One-way: ready before the 30 seconds are up. */
  startTake(): void {
    this.thoughtEnough = true;
  }

  /**
   * The one-way format's thinking countdown, run from a fixed anchor so a page
   * loaded again carries on where it was. When it reaches zero the take starts.
   */
  private async think(turnId: string): Promise<void> {
    const anchor = this.oneWayAnchor(turnId);
    this.thoughtEnough = false;
    for (;;) {
      if (this.disposed || this.ending || this.state.turn.id !== turnId) return;
      const clock = oneWayClock(anchor, Date.now());
      if (clock.phase !== 'thinking' || this.thoughtEnough) return;
      this.set({ phase: 'thinking', oneWay: clock });
      await new Promise((r) => setTimeout(r, Math.min(250, clock.thinkingLeftMs)));
    }
  }

  /** Shows this question's text to someone practicing without it; the next one is hidden again. */
  revealQuestion(): void {
    if (this.practice) this.set({ showQuestion: true });
  }

  /** The question can be hidden, but one that could not be read aloud has to be seen. */
  private showUnspoken(): void {
    if (!this.state.showQuestion) this.set({ showQuestion: true, notice: 'The voice did not work, so here is the question in writing.' });
  }

  /** Put the answer on hold (practice mode). The one-way format has no pause: one take. */
  pause(): void {
    if (!this.practice || this.oneWay || this.state.phase !== 'listening' || this.state.paused || this.state.repeating) return;
    this.recorder.pause();
    this.live.stop();
    this.event('answer_paused', { ms: Math.round(this.recorder.elapsedMs) });
    this.set({ paused: true, elapsedMs: this.recorder.elapsedMs });
    let pings = 0;
    this.pausePing = setInterval(() => {
      if (++pings > PAUSE_PINGS) this.stopPing();
      else this.event('answer_paused', { still: true });
    }, PAUSE_PING_MS);
  }

  private stopPing(): void {
    if (this.pausePing) clearInterval(this.pausePing);
    this.pausePing = null;
  }

  resume(): void {
    if (this.state.phase !== 'listening' || !this.state.paused) return;
    this.stopPing();
    this.recorder.resume();
    if (this.state.liveAvailable) this.live.start(true);
    this.event('answer_resumed');
    this.set({ paused: false });
  }

  /** "Could you repeat that?": reads the question once more (interview mode). */
  async repeat(): Promise<void> {
    const { turn, phase, repeatUsed } = this.state;
    if (this.practice || phase !== 'listening' || repeatUsed) return;
    this.hush();
    this.recorder.pause();
    this.set({ repeating: true, repeatUsed: true });
    this.event('question_repeated');
    const { ok } = await this.speakQuestion();
    if (this.disposed || this.ending || this.state.turn.id !== turn.id || this.state.phase !== 'listening') return;
    if (!ok) this.showUnspoken();
    this.recorder.resume();
    this.set({ repeating: false });
  }

  /** Skip the spoken question (practice mode, where its text is on screen or one click away). */
  skipSpeaking(): void {
    if (this.practice) stopSpeaking();
  }

  private async listen(): Promise<void> {
    let s: MediaStream;
    try {
      s = await microphone();
    } catch (e) {
      const msg = e instanceof MicError ? e.message : 'The microphone could not start.';
      this.event('mic_error', { message: msg });
      this.set({ phase: 'failed', error: `${msg} Allow microphone access for this site, then reload the page to continue this interview.` });
      return;
    }
    if (this.ending || this.disposed) return;
    this.recorder.start(s);
    this.nextPingMs = PAUSE_PING_MS;
    const liveOn = this.practice && this.deps.liveTranscript && this.live.start();
    // Firefox has no speech recognition at all: say so, as when it has it and it fails.
    const liveFailed = this.practice && this.deps.liveTranscript && !liveOn;
    this.set({
      phase: 'listening', liveAvailable: liveOn, liveFailed, live: '',
      oneWay: this.oneWay ? { phase: 'recording', thinkingLeftMs: 0, recordingLeftMs: ONE_WAY.answerMs } : null,
    });
    this.event('recording_started');
    // The nudge needs to know when the voice has stopped, so it never lands mid-word.
    this.quietMs = 0;
    this.nudged = false;
    this.meter = levelMeter(s, (level) => { this.quietMs = level > 0.04 ? 0 : this.quietMs + 80; });
    this.timer = setInterval(() => this.tick(), 200);
  }

  private stopMeter(): void {
    this.meter?.();
    this.meter = null;
  }

  private tick(): void {
    if (this.state.paused || this.state.repeating) return;
    const ms = this.recorder.elapsedMs;
    const maxAnswerMs = this.answerLimitMs;
    // The one-way format puts its own clock on screen instead of the 10-minute warning.
    if (this.oneWay) this.set({ oneWay: { phase: 'recording', thinkingLeftMs: 0, recordingLeftMs: Math.max(0, maxAnswerMs - ms) } });
    if (!this.nudged && this.nudgeNow()) {
      void this.nudge();
      return;
    }
    const { warnAtMs } = this.deps.config;
    if (!this.oneWay && !this.state.warned && ms >= warnAtMs) {
      this.event('warning_shown');
      this.set({ warned: true });
    }
    // The server reads 15 idle minutes as ended.
    if (ms >= this.nextPingMs) {
      this.nextPingMs += PAUSE_PING_MS;
      this.event('answer_continuing', { ms: Math.round(ms) });
    }
    if (ms >= maxAnswerMs) {
      this.event('answer_timeout');
      void this.done(true);
      return;
    }
    this.set({ elapsedMs: ms });
  }

  private stopListening(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.stopPing();
    this.stopMeter();
    this.live.stop();
  }

  /**
   * The off-track nudge: the interviewer cuts in once, in a gap between words,
   * and asks for the result. The recorder is paused while its line plays, so
   * our voice is never in their answer or in the times measured from it.
   */
  private async nudge(): Promise<void> {
    // Set before the first await: one interruption per answer, whatever else happens.
    this.nudged = true;
    const atMs = Math.round(this.recorder.elapsedMs);
    this.recorder.pause();
    this.live.stop();
    this.event('nudge', { atMs });
    // 'repeating' is the interviewer talking mid-answer: Pause and Done wait for it, so neither
    // can start the recorder under our own voice.
    this.set({ nudgeAtMs: atMs, repeating: true });
    try {
      await this.sayNudge();
    } finally {
      const listening = this.state.phase === 'listening' && !this.ending && !this.disposed;
      if (listening) {
        this.recorder.resume();
        if (this.state.liveAvailable) this.live.start(true);
        this.quietMs = 0;
        this.set({ repeating: false });
      }
    }
  }

  /** Says the nudge: the recorded clip in the interviewer's voice, or the voice provider when it is missing. */
  private async sayNudge(): Promise<void> {
    if (this.deps.config.serverTts && this.fillers.play('nudge')) return this.fillers.finished();
    // No recorded clip (never made, or removed): a voice is better than silence here,
    // even though a provider takes a moment to start.
    await speak(NUDGE_TEXT, this.deps.config.serverTts ? { serverUrl: api.ttsUrl(NUDGE_TEXT) } : {});
  }

  /** Whether the interviewer may cut in on this answer right now (the rule is in @isim/core/nudge). */
  private nudgeNow(): boolean {
    return mayNudge({
      mode: this.state.interview.mode, format: this.state.interview.format, kind: this.state.turn.kind,
      elapsedMs: this.recorder.elapsedMs, quietMs: this.quietMs, enabled: this.deps.nudge !== false, alreadyNudged: this.nudged,
    });
  }

  /** Done answering (or the time limit). */
  async done(timedOut = false): Promise<void> {
    if (this.state.phase !== 'listening' || this.state.repeating) return;
    // Leave 'listening' before the first await, so a second Done (or the timer) is a no-op.
    this.set({ phase: 'uploading', confirmingEnd: false, paused: false, oneWay: null,
      notice: timedOut ? `Time is up for this answer (${duration(this.answerLimitMs)}). Sending it now.` : null });
    this.stopListening();
    const rec = await this.recorder.stop();
    if (this.ending) return;
    if (!timedOut) this.event('answer_done', { ms: Math.round(rec.ms) });
    this.set({ elapsedMs: rec.ms });
    // A one-way interview has nobody listening live: no acknowledgement at all.
    if (!this.oneWay) this.acknowledge();
    // Decoding the recording is what finds the lost audio and the pitch track, and
    // nothing on the server needs either: the answer goes as it is recorded, and
    // the numbers follow on their own request while the next question is asked.
    await this.upload(rec.blob, rec.ms, timedOut, 0, decodeRecording(rec.blob));
  }

  private async upload(blob: Blob, ms: number, timedOut: boolean, attempt: number, decoded: Promise<AudioBuffer | null>): Promise<void> {
    const { interview, turn } = this.state;
    try {
      // The interruption is told to the server, so the trace says why the answer stopped there.
      const nudged = this.state.nudgeAtMs === null ? undefined : { atMs: this.state.nudgeAtMs, text: NUDGE_TEXT };
      const r = await api.answer(interview.id, { turnId: turn.id, audio: blob, recordingMs: ms, timedOut, nudged });
      this.hush();
      // Working out the pitch track is heavy on the page, so it starts only after
      // the next question is already on its way: it must not delay the voice.
      const sendNumbers = () => { this.lostStored = this.sendNumbers(decoded, interview.id, turn.id); };
      if (this.ending || this.disposed) return sendNumbers();
      if (!r.next) {
        sendNumbers();
        await this.waitForLostAudio();
        if (this.ending || this.disposed) return;
        this.set({ phase: 'finished', interview: r.interview, answered: this.state.answered + 1, notice: null });
        return;
      }
      this.set({ interview: r.interview, turn: r.next, answered: this.state.answered + 1, notice: null });
      const asked = this.ask();
      sendNumbers();
      await asked;
    } catch (e) {
      this.hush();
      if (this.ending || this.disposed) return;
      // The first try was stored and only its reply was lost, so its numbers are still to be sent.
      // (A conflict on a first try is another tab's answer: these are not its numbers.)
      if (e instanceof ApiError && e.code === 'conflict' && attempt > 0) this.lostStored = this.sendNumbers(decoded, interview.id, turn.id);
      // Already answered (a retry after a lost reply, or another tab): pick up from the server's state.
      if (e instanceof ApiError && e.code === 'conflict' && (await this.resync())) return;
      if (e instanceof ApiError && e.code === 'empty_transcript') {
        this.set({ notice: `${e.message}` });
        await this.listen();
        return;
      }
      if (e instanceof ApiError && (e.code === 'network' || e.code === 'timeout') && attempt === 0) {
        this.set({ notice: 'Connection trouble. Trying again…' });
        await new Promise((r) => setTimeout(r, 1500));
        return this.upload(blob, ms, timedOut, 1, decoded);
      }
      const msg = e instanceof ApiError ? e.message : 'Something went wrong while saving your answer.';
      this.event('upload_error', { message: msg });
      this.set({ phase: 'failed', error: msg });
    }
  }

  /**
   * The interviewer's acknowledgement, said as soon as the answer is in: it is
   * what a person says while they take an answer in, and it covers the wait for
   * the next question (the recording has stopped, so it cannot reach the answer).
   */
  private acknowledge(): void {
    const kind = fillerFor(this.state.answered);
    if (kind) this.say(kind);
    // Still nothing after a couple of seconds: the other sound rather than dead air.
    this.longWait = setTimeout(() => {
      this.longWait = null;
      if (this.state.phase === 'uploading' && !this.ending && !this.disposed) this.say(fillerForLongWait(kind));
    }, LONG_WAIT_MS);
  }

  /** Says one acknowledgement: the recorded clip in the interviewer's voice, or the browser's voice.
   *  There is no server request for the clip on purpose: it would start after the wait, not in it. */
  private say(kind: FillerKind): void {
    if (this.deps.config.serverTts) {
      // No recorded clip (removed, or never made): say nothing rather than ask the
      // provider, which would arrive too late and could talk over the question.
      if (!this.fillers.play(kind)) return;
    } else {
      // The browser's own voice: ask() cancels it when the question starts.
      void speak(FILLER_TEXT[kind]);
    }
    this.event('filler_spoken', { kind });
  }

  /**
   * Stops the acknowledgement and the wait it was filling. `stopSpeaking` takes
   * up the whole voice channel, so nothing the interviewer was saying can still
   * be heard under the question that is about to start.
   */
  private hush(): void {
    if (this.longWait) clearTimeout(this.longWait);
    this.longWait = null;
    stopSpeaking();
    this.fillers.stop();
  }

  /**
   * Sends what the browser worked out from the recording — where the microphone
   * lost sound, and the pitch track — on their own request, once the answer is
   * stored. Both only feed the report, so a failure costs measures, not the turn.
   * Leaving the page's live screen does not stop it: the report needs them.
   *
   * The lost audio goes first and on its own, and this resolves once it is
   * stored: without it the report would blame the candidate for the gaps.
   */
  private async sendNumbers(decoded: Promise<AudioBuffer | null>, interviewId: string, turnId: string): Promise<void> {
    const audio = await decoded;
    if (!audio) return;
    const lost = lostAudioOf(audio);
    if (lost.length) api.event(interviewId, 'audio_lost', turnId, { ms: lostMs(lost), spans: lost });
    const notice = lostNotice(lost);
    const live = this.state.phase !== 'finished' && this.state.phase !== 'failed';
    if (notice && live && this.state.interview.id === interviewId && !this.state.notice) this.set({ notice });
    if (lost.length && !(await api.answerNumbers(interviewId, turnId, { lostAudio: lost }))) {
      await api.answerNumbers(interviewId, turnId, { lostAudio: lost });
    }
    // The pitch track is heavy on the page: it goes last, when nothing waits on it.
    // Never alongside the lost audio: both rewrite the same stored answer.
    setTimeout(() => {
      try { void api.answerNumbers(interviewId, turnId, { pitch: pitchOf(audio) }); } catch { /* only costs the pitch measures */ }
    }, 0);
  }

  /** The report starts the moment the interview is finished, and reads the lost audio then. */
  private waitForLostAudio(): Promise<void> {
    return Promise.race([this.lostStored.catch(() => {}), new Promise<void>((r) => setTimeout(r, LOST_AUDIO_WAIT_MS))]);
  }

  /** Re-reads the interview and continues from its open turn; false when that is not possible. */
  private async resync(): Promise<boolean> {
    try {
      const v = await api.view(this.state.interview.id);
      if (this.ending || this.disposed) return true;
      const answered = v.turns.filter((t) => t.answer).length;
      if (v.interview.status !== 'in_progress') {
        await this.waitForLostAudio();
        if (this.ending || this.disposed) return true;
        this.set({ phase: 'finished', interview: v.interview, answered, notice: null });
        return true;
      }
      const open = v.turns.find((t) => !t.answer);
      if (!open) return false;
      this.set({ interview: v.interview, turn: open, answered, notice: null });
      if (open.id !== this.state.turn.id || this.state.phase !== 'listening') await this.ask();
      return true;
    } catch {
      return false;
    }
  }

  askEnd(): void { this.set({ confirmingEnd: true }); }
  cancelEnd(): void { this.set({ confirmingEnd: false }); }

  /** End interview: the answer in progress is discarded (it was never submitted). */
  async end(): Promise<void> {
    this.ending = true;
    this.hush();
    this.stopListening();
    this.recorder.cancel();
    stopSpeaking();
    this.set({ phase: 'uploading', confirmingEnd: false, notice: 'Ending the interview…' });
    try {
      const { interview } = await api.end(this.state.interview.id);
      await this.waitForLostAudio();
      this.set({ phase: 'finished', interview, notice: null });
    } catch (e) {
      this.set({ phase: 'failed', error: e instanceof ApiError ? e.message : 'Could not end the interview.' });
    }
  }

  dispose(): void {
    this.hush();
    this.stopListening();
    this.stopMeter();
    this.recorder.cancel();
    stopSpeaking();
    this.disposed = true;
    this.listeners.clear();
  }
}
