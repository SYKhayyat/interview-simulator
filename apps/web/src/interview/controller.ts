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
import { decodeRecording, LiveTranscript, lostAudioOf, microphone, MicError, pitchOf, Recorder, speak, stopSpeaking } from '../lib/media.ts';
import { FILLER_TEXT, fillerFor, fillerForLongWait, type FillerKind } from '@isim/core';
import { lostMs, type Span } from '@isim/core/lost-audio';

export type Phase = 'speaking' | 'listening' | 'uploading' | 'finished' | 'failed';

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
  /**
   * Whether it is the interviewer's turn to be heard: the question being asked (from
   * the moment its sound is requested), or the one being read again. The sound wave is this and nothing else — the mic
   * is not heard by the page, and waiting for an answer is not a sound.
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
}

export class InterviewController {
  state: InterviewState;
  private listeners = new Set<Listener>();
  private recorder = new Recorder();
  private readonly fillers = new Fillers();
  /** Set while the wait for the next question is still running. */
  private longWait: ReturnType<typeof setTimeout> | null = null;
  /** The voice did not play for the current turn: the wave stays quiet with it. */
  private voiceFailed = false;
  private live: LiveTranscript;
  private timer: ReturnType<typeof setInterval> | null = null;
  private pausePing: ReturnType<typeof setInterval> | null = null;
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
      paused: false, repeating: false, repeatUsed: false, showQuestion: interview.mode === 'practice',
      voicePlaying: false,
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
    this.state.voicePlaying = !this.voiceFailed && (phase === 'speaking' || (phase === 'listening' && repeating));
    for (const l of this.listeners) l(this.state);
  }

  private event(type: string, data?: Record<string, unknown>): void {
    api.event(this.state.interview.id, type, this.state.turn.id, data);
  }

  private get practice(): boolean { return this.state.interview.mode === 'practice'; }

  private speakQuestion(): Promise<{ ok: boolean }> {
    const { prompt } = this.state.turn;
    return speak(prompt, this.deps.config.serverTts ? { serverUrl: api.ttsUrl(prompt) } : {});
  }

  /** Ask the current turn: show it (practice mode), speak it, then listen. */
  async ask(): Promise<void> {
    const { turn } = this.state;
    this.hush();
    this.voiceFailed = false;
    this.set({ phase: 'speaking', elapsedMs: 0, warned: false, live: '', error: null, paused: false, repeating: false, repeatUsed: false, showQuestion: this.practice });
    this.event('question_shown');
    const { ok } = await this.speakQuestion();
    if (this.disposed || this.state.turn.id !== turn.id) return;
    // end() stops the voice, which resolves the wait above.
    if (this.ending) return;
    this.event(ok ? 'question_spoken' : 'tts_error');
    if (!ok) this.showUnspoken();
    await this.listen();
  }

  /** Interview mode hides the question, but one that could not be read aloud has to be seen. */
  private showUnspoken(): void {
    this.voiceFailed = true;
    // The set() is what recomputes voicePlaying, so it runs even when the text is already up.
    if (!this.state.showQuestion) this.set({ showQuestion: true, notice: 'The voice did not work, so here is the question in writing.' });
    else this.set({});
  }

  /** Put the answer on hold (practice mode). */
  pause(): void {
    if (!this.practice || this.state.phase !== 'listening' || this.state.paused) return;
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
    this.voiceFailed = false;
    this.set({ repeating: true, repeatUsed: true });
    this.event('question_repeated');
    const { ok } = await this.speakQuestion();
    if (this.disposed || this.ending || this.state.turn.id !== turn.id || this.state.phase !== 'listening') return;
    if (!ok) this.showUnspoken();
    this.recorder.resume();
    this.set({ repeating: false });
  }

  /** Skip the spoken question (practice mode, where its text is on screen). */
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
    this.set({ phase: 'listening', liveAvailable: liveOn, liveFailed, live: '' });
    this.event('recording_started');
    this.timer = setInterval(() => this.tick(), 200);
  }

  private tick(): void {
    if (this.state.paused || this.state.repeating) return;
    const ms = this.recorder.elapsedMs;
    const { maxAnswerMs, warnAtMs } = this.deps.config;
    if (!this.state.warned && ms >= warnAtMs) {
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
    // Leave 'listening' before the first await, so a second Done (or the timer) is a no-op.
    this.set({ phase: 'uploading', confirmingEnd: false, paused: false,
      notice: timedOut ? `Time is up for this answer (${duration(this.deps.config.maxAnswerMs)}). Sending it now.` : null });
    this.stopListening();
    const rec = await this.recorder.stop();
    if (this.ending) return;
    if (!timedOut) this.event('answer_done', { ms: Math.round(rec.ms) });
    this.set({ elapsedMs: rec.ms });
    this.acknowledge();
    // Decoding the recording is what finds the lost audio and the pitch track, and
    // nothing on the server needs either: the answer goes as it is recorded, and
    // the numbers follow on their own request while the next question is asked.
    await this.upload(rec.blob, rec.ms, timedOut, 0, decodeRecording(rec.blob));
  }

  private async upload(blob: Blob, ms: number, timedOut: boolean, attempt: number, decoded: Promise<AudioBuffer | null>): Promise<void> {
    const { interview, turn } = this.state;
    try {
      const r = await api.answer(interview.id, { turnId: turn.id, audio: blob, recordingMs: ms, timedOut });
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
    this.recorder.cancel();
    stopSpeaking();
    this.disposed = true;
    this.listeners.clear();
  }
}
