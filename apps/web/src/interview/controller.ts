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
import { api, ApiError, type AnswerResult, type ClientConfig, type Interview, type Turn } from '../api.ts';
import { Fillers } from '../lib/fillers.ts';
import type { Hint } from '@isim/core';
import { duration } from '../lib/format.ts';
import { decodeRecording, LiveTranscript, lostAudioOf, microphone, MicError, pitchOf, prepareVoice, Recorder, speak, stopSpeaking } from '../lib/media.ts';
import type { PreparedVoice } from '../lib/media.ts';
import { FILLER_TEXT, fillerFor, type FillerKind } from '@isim/core';
import { ONE_WAY, oneWayClock, type OneWayClock } from '@isim/core/formats';
import { lostMs, type Span } from '@isim/core/lost-audio';

/** 'thinking' is the one-way format's countdown: the question is on screen, nothing is recorded yet. */
export type Phase = 'speaking' | 'thinking' | 'listening' | 'uploading' | 'finished' | 'failed';

export interface InterviewState {
  phase: Phase;
  /** The AI Grader account types its answers; no microphone is used. */
  typed: boolean;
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
  /** It was put on hold because the person left the page, on a phone. */
  pausedAway: boolean;
  /** The microphone went away mid-answer: what was recorded is kept, and nothing more is. */
  micLost: boolean;
  /** The question is being read again (interview mode, once per question). */
  repeating: boolean;
  repeatUsed: boolean;
  /** Whether the question's text is on screen. */
  showQuestion: boolean;
  /** The one-way format's clock: thinking, then the one take. Null in every other format. */
  oneWay: OneWayClock | null;
  /** The interviewer's answer to the candidate's own questions, being read out before the interview ends. */
  reply: string | null;
  /** The report so far is open, and the interview is paused behind it (practice mode). */
  checkingIn: boolean;
  /** The tip on the last answer, kept until the next answer replaces it. */
  hint: Hint | null;
  /**
   * Whether a question (or the closing reply) can be heard right now: from its first
   * sound, not from when that sound was asked for. The sound wave is this and nothing
   * else: the mic is not heard by the page, and waiting for an answer is not a sound.
   */
  voicePlaying: boolean;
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
 * How long after Done the interviewer breaks the silence. The next question is
 * usually ready within 2 s, and a clip would only hold that one up.
 */
const LONG_WAIT_MS = 2500;
/** How long the end of the interview waits for the last answer's lost audio to be stored. */
const LOST_AUDIO_WAIT_MS = 3000;

type Listener = (s: InterviewState) => void;

export interface ControllerDeps {
  config: ClientConfig;
  /** Off on phones: mobile browsers give the mic to one consumer at a time. */
  liveTranscript: boolean;
  /**
   * How long the recording runs on after Done. People press it on their last
   * word, and stopping on the click clipped the end of the answer.
   */
  doneTailMs?: number;
  /** This page picked up an interview someone else's page started (see oneWayAnchor). */
  resumed?: boolean;
  /** Practice mode writes each question on screen, unless this is false. */
  questionText?: boolean;
  /** Tips between answers are on (practice mode); false asks the server not to write one. */
  hints?: boolean;
  /** On phones: a page that is left or locked records silence or nothing, so practice pauses instead. */
  pauseWhenAway?: boolean;
  /** The AI Grader account: answers are typed, and no microphone is requested. */
  typedAnswers?: boolean;
}

export class InterviewController {
  state: InterviewState;
  private listeners = new Set<Listener>();
  private recorder = new Recorder();
  private readonly fillers = new Fillers();
  /** Set while the wait for the next question is still running. */
  private longWait: ReturnType<typeof setTimeout> | null = null;
  /** A question or the closing reply can be heard. */
  private audible = false;
  /** Which spoken line is the current one, so an older one ending does not quiet the wave of a newer. */
  private lineNo = 0;
  /** The person skipped the current line, perhaps before it had begun. */
  private skipped = false;
  private live: LiveTranscript;
  private timer: ReturnType<typeof setInterval> | null = null;
  private pausePing: ReturnType<typeof setInterval> | null = null;
  /** One-way: the person chose to start the take early. */
  private thoughtEnough = false;
  /** Recorded time at which to next tell the server a long answer is still going. */
  private nextPingMs = PAUSE_PING_MS;
  /** Settles once the latest answer's lost audio is stored, or there was none. */
  private lostStored: Promise<void> = Promise.resolve();
  private disposed = false;
  /** Set by end(): replies to an answer still in flight must not move the screen on. */
  private ending = false;
  /** End was confirmed while an answer was on its way: end as soon as it is saved. */
  private endRequested = false;
  /** The answer was running when the check-in opened, so the recorder is left running again on return. */
  private resumeAfterCheckIn = false;
  /** Which asking of a question is the current one. A check-in cancels the one under way: its voice must not open the mic. */
  private askNo = 0;
  /** The page is hidden: another app is in front, or the phone is locked. */
  private away = false;
  /** The last answer that could not be saved, kept so it can be sent again (idea 4). */
  private unsent: { blob: Blob; ms: number; timedOut: boolean } | null = null;
  /** The record of a typed answer waiting to be sent, or null. */
  private unsentText: { text: string; timedOut: boolean } | null = null;
  /** What the grader has typed for the current answer. */
  private typedText = '';

  constructor(interview: Interview, turn: Turn, answered: number, private readonly deps: ControllerDeps) {
    this.state = {
      phase: 'speaking', typed: !!deps.typedAnswers, interview, turn, answered, elapsedMs: 0, warned: false, live: '',
      liveAvailable: false, liveFailed: false, notice: null, error: null, confirmingEnd: false,
      paused: false, pausedAway: false, micLost: false, repeating: false, repeatUsed: false, showQuestion: !!deps.typedAnswers || (interview.mode === 'practice' && (interview.format === 'one_way' || deps.questionText !== false)), oneWay: null, reply: null,
      checkingIn: false, hint: null, voicePlaying: false,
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
    // Derived on every change, so no state has to be told about the voice twice.
    // Read again only counts while listening: ending the interview mid-repeat stops the voice.
    const { phase, repeating } = this.state;
    this.state.voicePlaying = this.audible && (phase === 'speaking' || (phase === 'listening' && repeating));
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

  /**
   * Says one line in the interviewer's voice. An acknowledgement still being said is
   * left to finish and the line follows it directly: its sound is fetched meanwhile, so
   * "Hmm, okay." is not followed by a silence. `current` says whether the line is
   * still wanted once that is over. `startMs` is the time until it was heard.
   */
  private async sayLine(text: string, current: () => boolean): Promise<{ ok: boolean; startMs?: number }> {
    const asked = Date.now();
    const line = ++this.lineNo;
    this.skipped = false;
    this.audible = false;
    const serverUrl = this.deps.config.serverTts ? api.ttsUrl(text) : undefined;
    let prepared: PreparedVoice | undefined;
    if (serverUrl && this.fillers.over) {
      prepared = prepareVoice(serverUrl);
      await this.fillers.over;
      if (!current() || this.skipped) {
        prepared.discard();
        return { ok: true };
      }
    }
    let startMs: number | undefined;
    const onStart = () => {
      if (line !== this.lineNo) return;
      startMs = Date.now() - asked;
      this.audible = true;
      this.set({});
    };
    const { ok } = await speak(text, { ...(serverUrl ? { serverUrl } : {}), ...(prepared ? { prepared } : {}), onStart });
    if (line === this.lineNo) {
      this.audible = false;
      this.set({});
    }
    return { ok, startMs };
  }

  /** Ask the current turn: show it (practice mode), speak it, then listen. */
  async ask(): Promise<void> {
    const no = ++this.askNo;
    const current = () => !this.disposed && !this.ending && this.askNo === no;
    this.endLongWait();
    this.typedText = '';
    // An acknowledgement being said is left to finish: the question follows it.
    if (!this.fillers.over) stopSpeaking();
    this.audible = false;
    this.set({ phase: 'speaking', elapsedMs: 0, warned: false, live: '', error: null, paused: false, pausedAway: false, micLost: false, repeating: false, repeatUsed: false, showQuestion: this.state.typed || (this.practice && (this.oneWay || this.deps.questionText !== false)), oneWay: null });
    this.event('question_shown');
    const { ok, startMs } = await this.sayLine(this.state.turn.prompt, current);
    // end() and a check-in both stop the voice, which resolves the wait above.
    if (!current()) return;
    this.event(ok ? 'question_spoken' : 'tts_error', startMs === undefined ? undefined : { startMs });
    if (!ok) this.showUnspoken();
    // One-way: the question has been read out, so the clock to think starts here.
    if (this.oneWay) await this.think(this.state.turn.id);
    if (!current()) return;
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
    if (!this.practice || this.oneWay || this.state.phase !== 'listening' || this.state.paused || this.state.micLost) return;
    this.recorder.pause();
    this.live.stop();
    this.event('answer_paused', { ms: Math.round(this.recorder.elapsedMs) });
    this.set({ paused: true, elapsedMs: this.recorder.elapsedMs });
    this.startPing();
  }

  /** The page was left, or is back. Coming back does not record again by itself: the person says when. */
  setAway(away: boolean): void {
    this.away = away;
    if (away) this.pauseAway();
  }

  private pauseAway(): void {
    if (!this.deps.pauseWhenAway || this.state.paused) return;
    this.pause();
    if (this.state.paused) this.set({ pausedAway: true });
  }

  /** The recording ended by itself. Saying so matters most: the screen must not go on showing "Recording". */
  private micGone(): void {
    if (this.state.phase !== 'listening' || this.ending || this.disposed) return;
    this.live.stop();
    this.event('mic_lost', { ms: Math.round(this.recorder.elapsedMs) });
    this.set({ micLost: true, paused: false, pausedAway: false, elapsedMs: this.recorder.elapsedMs });
    this.startPing();
  }

  /** Nothing is being recorded, but the person is still here. */
  private startPing(): void {
    this.stopPing();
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
    this.set({ paused: false, pausedAway: false });
  }

  /** "Could you repeat that?": reads the question once more (interview mode). */
  async repeat(): Promise<void> {
    const { turn, phase, repeatUsed } = this.state;
    if (this.practice || phase !== 'listening' || repeatUsed || this.state.micLost) return;
    this.hush();
    this.recorder.pause();
    this.set({ repeating: true, repeatUsed: true });
    this.event('question_repeated');
    const { ok } = await this.sayLine(turn.prompt, () => true);
    if (this.disposed || this.ending || this.state.turn.id !== turn.id || this.state.phase !== 'listening') return;
    if (!ok) this.showUnspoken();
    this.recorder.resume();
    this.set({ repeating: false });
  }

  /** Skip the spoken question (practice mode, where its text is on screen or one click away), or the closing reply (the report shows it). */
  skipSpeaking(): void {
    if (!this.practice && !this.state.reply) return;
    this.skipped = true;
    stopSpeaking();
  }

  /**
   * "How am I doing so far?" (practice mode): the question is set aside and the
   * answer in progress is paused, not thrown away. Nothing is recorded behind the
   * panel: a question still being read out is cancelled, so its end cannot open the
   * microphone. The server is pinged meanwhile, so a long look is not read as an
   * abandoned interview. The screen opens the report itself; this only holds the interview still.
   */
  checkIn(): void {
    const { phase, paused, checkingIn, reply } = this.state;
    // The closing reply is spoken too, but the interview is over: the report is next.
    if (!this.practice || this.oneWay || checkingIn || reply) return;
    // Nothing to ask or answer yet (uploading, finished, failed): there is no moment to stop in.
    if (phase !== 'listening' && phase !== 'speaking') return;
    if (phase === 'speaking') this.askNo++;
    this.hush();
    this.resumeAfterCheckIn = phase === 'listening' && !paused && !this.state.micLost;
    if (this.resumeAfterCheckIn) this.pause();
    else if (phase === 'speaking') this.startPing();
    this.set({ checkingIn: true });
    this.event('checkpoint_opened', { answered: this.state.answered });
  }

  /** Back to the interview, where it stopped. */
  backToInterview(): void {
    if (!this.state.checkingIn) return;
    this.set({ checkingIn: false });
    this.event('checkpoint_closed');
    // The question's reading was cut off by the check-in and nothing was recorded:
    // read it again. Its text is on screen in practice mode, so nothing is lost.
    if (this.state.phase === 'speaking') { this.stopPing(); void this.ask(); return; }
    if (this.resumeAfterCheckIn && this.state.paused) this.resume();
    this.resumeAfterCheckIn = false;
  }

  /** What the grader typed for the current answer. */
  setTypedText(text: string): void {
    this.typedText = text;
  }

  private async listen(): Promise<void> {
    const no = this.askNo;
    // Typed answers: no microphone is requested or required anywhere on this path.
    if (this.state.typed) {
      if (this.ending || this.disposed || this.askNo !== no) return;
      this.set({
        phase: 'listening', liveAvailable: false, liveFailed: false, live: '', micLost: false, pausedAway: false,
        oneWay: this.oneWay ? { phase: 'recording', thinkingLeftMs: 0, recordingLeftMs: ONE_WAY.answerMs } : null,
      });
      return;
    }
    let s: MediaStream;
    try {
      s = await microphone();
    } catch (e) {
      if (this.askNo !== no) return; // a check-in opened meanwhile; coming back asks for the microphone again
      const msg = e instanceof MicError ? e.message : 'The microphone could not start.';
      this.event('mic_error', { message: msg });
      this.set({ phase: 'failed', error: `${msg} Allow microphone access for this site, then reload the page to continue this interview.` });
      return;
    }
    if (this.ending || this.disposed || this.askNo !== no) return;
    this.recorder.start(s, () => this.micGone());
    this.nextPingMs = PAUSE_PING_MS;
    const liveOn = this.practice && this.deps.liveTranscript && this.live.start();
    // Firefox has no speech recognition at all: say so, as when it has it and it fails.
    const liveFailed = this.practice && this.deps.liveTranscript && !liveOn;
    this.set({
      phase: 'listening', liveAvailable: liveOn, liveFailed, live: '', micLost: false, pausedAway: false,
      oneWay: this.oneWay ? { phase: 'recording', thinkingLeftMs: 0, recordingLeftMs: ONE_WAY.answerMs } : null,
    });
    this.event('recording_started');
    this.timer = setInterval(() => this.tick(), 200);
    // The question finished playing while the page was away.
    if (this.away) this.pauseAway();
  }

  private tick(): void {
    if (this.state.paused || this.state.repeating || this.state.micLost) return;
    const ms = this.recorder.elapsedMs;
    const maxAnswerMs = this.answerLimitMs;
    // The one-way format puts its own clock on screen instead of the 10-minute warning.
    if (this.oneWay) this.set({ oneWay: { phase: 'recording', thinkingLeftMs: 0, recordingLeftMs: Math.max(0, maxAnswerMs - ms) } });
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
    this.live.stop();
  }

  /** Done answering (or the time limit). */
  async done(timedOut = false): Promise<void> {
    if (this.state.phase !== 'listening' || this.state.repeating) return;
    if (this.state.typed) {
      const text = this.typedText.trim();
      if (!text) {
        this.set({ notice: 'Type your answer before sending it.' });
        return;
      }
      // Leave 'listening' before the first await, so a second Done (or the timer) is a no-op.
      this.set({ phase: 'uploading', confirmingEnd: false, paused: false, pausedAway: false, micLost: false, oneWay: null, notice: null });
      this.stopListening();
      this.event('answer_done', { chars: text.length });
      await this.uploadTyped(text, timedOut, 0);
      return;
    }
    // Nothing is being said into a paused or lost microphone.
    const tail = timedOut || this.state.paused || this.state.micLost ? 0 : this.deps.doneTailMs ?? 0;
    // Leave 'listening' before the first await, so a second Done (or the timer) is a no-op.
    this.set({ phase: 'uploading', confirmingEnd: false, paused: false, pausedAway: false, micLost: false, oneWay: null,
      notice: timedOut ? `Time is up for this answer (${duration(this.answerLimitMs)}). Sending it now.` : null });
    this.stopListening();
    if (tail) {
      await new Promise((r) => setTimeout(r, tail));
      // Ending or leaving the page cancels the recorder: there is nothing to stop.
      if (this.ending || this.disposed) return;
    }
    const rec = await this.recorder.stop();
    if (this.ending) return;
    if (!timedOut) this.event('answer_done', { ms: Math.round(rec.ms) });
    this.set({ elapsedMs: rec.ms });
    // A one-way interview has nobody listening live: no acknowledgement at all.
    if (!this.oneWay) this.breakLongWait();
    // Decoding the recording is what finds the lost audio and the pitch track, and
    // nothing on the server needs either: the answer goes as it is recorded, and
    // the numbers follow on their own request while the next question is asked.
    await this.upload(rec.blob, rec.ms, timedOut, 0, decodeRecording(rec.blob));
  }

  /** A typed answer goes to the server as text; there is no recording to decode or measure. */
  private async uploadTyped(text: string, timedOut: boolean, attempt: number): Promise<void> {
    const { interview, turn } = this.state;
    try {
      const r = await api.answerTyped(interview.id, { turnId: turn.id, text, timedOut, hints: this.practice && this.deps.hints !== false });
      if (this.ending || this.disposed) return;
      await this.afterAnswer(r, turn, () => {});
    } catch (e) {
      this.hush();
      if (this.ending || this.disposed) return;
      if (e instanceof ApiError && e.code === 'conflict' && (await this.resync())) return;
      if (e instanceof ApiError && e.code === 'empty_transcript') {
        if (this.endRequested) return this.end();
        this.set({ notice: `${e.message}` });
        await this.listen();
        return;
      }
      if (e instanceof ApiError && (e.code === 'network' || e.code === 'timeout') && attempt === 0) {
        this.set({ notice: 'Connection trouble. Trying again…' });
        await new Promise((r) => setTimeout(r, 1500));
        return this.uploadTyped(text, timedOut, 1);
      }
      const msg = e instanceof ApiError ? e.message : 'Something went wrong while saving your answer.';
      this.unsentText = { text, timedOut };
      this.event('upload_error', { message: msg });
      this.set({ phase: 'failed', error: msg });
    }
  }

  /** What happens after the server stores an answer, shared by voice and typed answers. */
  private async afterAnswer(r: AnswerResult, turn: Turn, sendNumbers: () => void): Promise<void> {
    this.unsent = null;
    this.unsentText = null;
    this.endLongWait();
    if (this.ending || this.disposed) return sendNumbers();
    if (!r.next) {
      const answered = this.state.answered + 1;
      const reply = r.answered?.reply;
      // The interview is over, but the interviewer still answers what they were asked.
      if (reply) this.set({ phase: 'speaking', interview: r.interview, answered, reply, notice: null, showQuestion: this.practice || this.state.typed });
      const spoken = reply ? this.sayLine(reply, () => !this.ending && !this.disposed) : null;
      sendNumbers();
      await spoken;
      if (this.ending || this.disposed) return;
      await this.waitForLostAudio();
      if (this.ending || this.disposed) return;
      this.set({ phase: 'finished', interview: r.interview, answered, notice: null });
      return;
    }
    this.set({ interview: r.interview, turn: r.next, answered: this.state.answered + 1, notice: null, hint: r.hint ?? null });
    if (this.endRequested) {
      sendNumbers();
      return this.end();
    }
    if (r.hint) this.event('hint_given', { why: r.hint.why, source: r.hint.source });
    const asked = this.ask();
    sendNumbers();
    await asked;
  }

  private async upload(blob: Blob, ms: number, timedOut: boolean, attempt: number, decoded: Promise<AudioBuffer | null>): Promise<void> {
    const { interview, turn } = this.state;
    try {
      const r = await api.answer(interview.id, { turnId: turn.id, audio: blob, recordingMs: ms, timedOut, hints: this.practice && this.deps.hints !== false });
      // Working out the pitch track is heavy on the page, so it starts only after
      // the next question is already on its way: it must not delay the voice.
      const sendNumbers = () => { this.lostStored = this.sendNumbers(decoded, interview.id, turn.id); };
      await this.afterAnswer(r, turn, sendNumbers);
    } catch (e) {
      this.hush();
      if (this.ending || this.disposed) return;
      // The first try was stored and only its reply was lost, so its numbers are still to be sent.
      // (A conflict on a first try is another tab's answer: these are not its numbers.)
      if (e instanceof ApiError && e.code === 'conflict' && attempt > 0) this.lostStored = this.sendNumbers(decoded, interview.id, turn.id);
      // Already answered (a retry after a lost reply, or another tab): pick up from the server's state.
      if (e instanceof ApiError && e.code === 'conflict' && (await this.resync())) return;
      if (e instanceof ApiError && e.code === 'empty_transcript') {
        if (this.endRequested) return this.end();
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
      // The recording stays in memory (until another answer begins), so "Send my
      // answer again" can resend it: losing a two-minute answer is the worst
      // thing this app can do to someone.
      this.unsent = { blob, ms, timedOut };
      this.event('upload_error', { message: msg });
      this.set({ phase: 'failed', error: msg });
    }
  }

  /** Whether the answer that just failed is still here to be sent again. */
  get canRetryAnswer(): boolean {
    return this.state.phase === 'failed' && (!!this.unsent || !!this.unsentText);
  }

  /** "Send my answer again": resends the recording that failed to save. */
  retryAnswer(): void {
    if (this.state.phase !== 'failed') return;
    this.endRequested = false;
    if (this.unsentText) {
      const { text, timedOut } = this.unsentText;
      this.set({ phase: 'uploading', error: null, notice: 'Sending your answer again…' });
      void this.uploadTyped(text, timedOut, 0);
      return;
    }
    const unsent = this.unsent;
    if (!unsent) return;
    this.set({ phase: 'uploading', error: null, notice: 'Sending your answer again…' });
    void this.upload(unsent.blob, unsent.ms, unsent.timedOut, 0, decodeRecording(unsent.blob));
  }

  /** A wait that runs on is broken with a sound ("Hmm, okay.") rather than left as dead air. */
  private breakLongWait(): void {
    this.longWait = setTimeout(() => {
      this.longWait = null;
      if (this.state.phase !== 'uploading' || this.ending || this.disposed) return;
      const kind = fillerFor(this.state.answered);
      // Without the server's voice there are no clips to match it: the browser's says it,
      // and ask() cuts it off when the question starts.
      if (this.deps.config.serverTts) this.sayClip(kind);
      else {
        void speak(FILLER_TEXT[kind]);
        this.event('filler_spoken', { kind });
      }
    }, LONG_WAIT_MS);
  }

  /** No recorded clip (removed, or never made): nothing is said, and the question just starts. */
  private sayClip(kind: FillerKind): void {
    if (this.fillers.play(kind)) this.event('filler_spoken', { kind });
  }

  private endLongWait(): void {
    if (this.longWait) clearTimeout(this.longWait);
    this.longWait = null;
  }

  /** Silences the interviewer altogether: the line or clip being said, and one about to be. */
  private hush(): void {
    this.endLongWait();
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
      // The conflict meant the answer was already saved: nothing is waiting to be sent.
      this.unsent = null;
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

  /** End interview: the answer in progress is sent and kept first (idea 5), when there is one. */
  async end(): Promise<void> {
    // Ending now would race the answer being saved and could leave it out of the report.
    if (this.state.phase === 'uploading' && !this.ending && !this.endRequested) {
      this.endRequested = true;
      this.set({ confirmingEnd: false, notice: 'Ending as soon as your answer is saved…' });
      return;
    }
    this.ending = true;
    this.hush();
    const { interview, turn } = this.state;
    let sent: Interview | null = null;
    if (this.state.phase === 'listening' && (this.state.typed ? !!this.typedText.trim() : this.recorder.elapsedMs >= 1000)) {
      // Send what was said so far, then end. An answer that cannot be saved
      // (nothing heard, offline) does not stop the ending: it just is not in the report.
      this.stopListening();
      this.set({ phase: 'uploading', confirmingEnd: false, notice: this.state.typed ? 'Sending your answer, then ending…' : 'Sending your answer in progress, then ending…' });
      if (this.state.typed) {
        const text = this.typedText.trim();
        try {
          const r = await api.answerTyped(interview.id, { turnId: turn.id, text, timedOut: false, hints: false, ending: true });
          sent = r.interview;
          this.event('answer_kept_on_end', { chars: text.length });
        } catch { /* the answer could not be saved; the interview still ends */ }
      } else {
        const rec = await this.recorder.stop();
        const decoded = decodeRecording(rec.blob);
        try {
          // ending: true stores the answer, writes no next question and finishes
          // the interview as ended early — the reply is already the ended interview.
          const r = await api.answer(interview.id, { turnId: turn.id, audio: rec.blob, recordingMs: rec.ms, timedOut: false, hints: false, ending: true });
          sent = r.interview;
          this.event('answer_kept_on_end', { ms: Math.round(rec.ms) });
          void this.sendNumbers(decoded, interview.id, turn.id);
        } catch { /* the answer could not be saved; the interview still ends */ }
      }
    } else {
      this.stopListening();
      this.recorder.cancel();
    }
    stopSpeaking();
    if (sent) {
      // The interview is already over; its lost-audio notes go out before the report reads them.
      await this.waitForLostAudio();
      this.set({ phase: 'finished', interview: sent, notice: null });
      return;
    }
    this.set({ phase: 'uploading', confirmingEnd: false, notice: 'Ending the interview…' });
    try {
      const { interview: ended } = await api.end(interview.id);
      await this.waitForLostAudio();
      this.set({ phase: 'finished', interview: ended, notice: null });
    } catch (e) {
      // The end may have gone through even though the reply was lost: check before failing.
      try {
        const v = await api.view(interview.id);
        if (v.interview.status !== 'in_progress') {
          await this.waitForLostAudio();
          this.set({ phase: 'finished', interview: v.interview, notice: null });
          return;
        }
      } catch { /* the view failed too; report the real error below */ }
      this.set({ phase: 'failed', error: e instanceof ApiError ? e.message : 'Could not end the interview.' });
    }
  }

  dispose(): void {
    this.hush();
    this.stopListening();
    this.recorder.cancel();
    stopSpeaking();
    this.unsent = null;
    this.disposed = true;
    this.listeners.clear();
  }
}
