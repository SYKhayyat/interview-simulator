// Controller for one live interview. Plain TypeScript with a subscribe()
// interface: the view only renders `state` and calls the public methods.
//
//   speaking ──(question spoken)──▶ listening ──(Done / 3:00)──▶ uploading
//      ▲                                ▲                            │
//      └───────────── next turn ────────┴── nothing heard (repeat) ──┤
//                                                                    ▼
//                                                  finished │ failed
import { api, ApiError, type ClientConfig, type Interview, type Turn } from '../api.ts';
import { LiveTranscript, microphone, MicError, pitchOf, Recorder, speak, stopSpeaking } from '../lib/media.ts';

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
  /** Plain-words message shown above the controls (not an error by itself). */
  notice: string | null;
  error: string | null;
  confirmingEnd: boolean;
}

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
  private live: LiveTranscript;
  private timer: ReturnType<typeof setInterval> | null = null;
  private disposed = false;
  /** Set by end(): replies to an answer still in flight must not move the screen on. */
  private ending = false;

  constructor(interview: Interview, turn: Turn, answered: number, private readonly deps: ControllerDeps) {
    this.state = {
      phase: 'speaking', interview, turn, answered, elapsedMs: 0, warned: false, live: '',
      liveAvailable: false, notice: null, error: null, confirmingEnd: false,
    };
    this.live = new LiveTranscript((text) => this.set({ live: text }));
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

  /** Ask the current turn: show it, speak it, then listen. */
  async ask(): Promise<void> {
    const { turn } = this.state;
    this.set({ phase: 'speaking', elapsedMs: 0, warned: false, live: '', error: null });
    this.event('question_shown');
    const { ok } = await speak(turn.prompt, this.deps.config.serverTts ? { server: () => api.tts(turn.prompt) } : {});
    if (this.disposed || this.state.turn.id !== turn.id) return;
    this.event(ok ? 'question_spoken' : 'tts_error');
    await this.listen();
  }

  /** Skip the spoken question (the text is on screen). */
  skipSpeaking(): void {
    stopSpeaking();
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
    this.recorder.start(s);
    const liveOn = this.deps.liveTranscript && this.live.start();
    this.set({ phase: 'listening', liveAvailable: liveOn, live: '' });
    this.event('recording_started');
    this.timer = setInterval(() => this.tick(), 200);
  }

  private tick(): void {
    const ms = this.recorder.elapsedMs;
    const { maxAnswerMs, warnAtMs } = this.deps.config;
    if (!this.state.warned && ms >= warnAtMs) {
      this.event('warning_shown');
      this.set({ warned: true });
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
    this.live.stop();
  }

  /** Done answering (or the 3:00 limit). */
  async done(timedOut = false): Promise<void> {
    if (this.state.phase !== 'listening') return;
    // Leave 'listening' before the first await, so a second Done (or the timer) is a no-op.
    this.set({ phase: 'uploading', confirmingEnd: false,
      notice: timedOut ? 'Time is up for this answer (3:00). Sending it now.' : null });
    this.stopListening();
    const rec = await this.recorder.stop();
    if (this.ending) return;
    if (!timedOut) this.event('answer_done', { ms: Math.round(rec.ms) });
    this.set({ elapsedMs: rec.ms });
    await this.upload(rec.blob, rec.ms, timedOut, 0);
  }

  private async upload(blob: Blob, ms: number, timedOut: boolean, attempt: number): Promise<void> {
    const { interview, turn } = this.state;
    try {
      // The pitch track is worked out while the answer uploads, and sent after it is accepted.
      const pitch = pitchOf(blob);
      const r = await api.answer(interview.id, { turnId: turn.id, audio: blob, recordingMs: ms, timedOut });
      void pitch.then((p) => { if (p) api.pitch(interview.id, turn.id, p); });
      if (this.ending || this.disposed) return;
      if (!r.next) {
        this.set({ phase: 'finished', interview: r.interview, answered: this.state.answered + 1, notice: null });
        return;
      }
      this.set({ interview: r.interview, turn: r.next, answered: this.state.answered + 1, notice: null });
      await this.ask();
    } catch (e) {
      if (this.ending || this.disposed) return;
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
        return this.upload(blob, ms, timedOut, 1);
      }
      const msg = e instanceof ApiError ? e.message : 'Something went wrong while saving your answer.';
      this.event('upload_error', { message: msg });
      this.set({ phase: 'failed', error: msg });
    }
  }

  /** Re-reads the interview and continues from its open turn; false when that is not possible. */
  private async resync(): Promise<boolean> {
    try {
      const v = await api.view(this.state.interview.id);
      if (this.ending || this.disposed) return true;
      const answered = v.turns.filter((t) => t.answer).length;
      if (v.interview.status !== 'in_progress') {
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
    this.stopListening();
    this.recorder.cancel();
    stopSpeaking();
    this.set({ phase: 'uploading', confirmingEnd: false, notice: 'Ending the interview…' });
    try {
      const { interview } = await api.end(this.state.interview.id);
      this.set({ phase: 'finished', interview, notice: null });
    } catch (e) {
      this.set({ phase: 'failed', error: e instanceof ApiError ? e.message : 'Could not end the interview.' });
    }
  }

  dispose(): void {
    this.stopListening();
    this.recorder.cancel();
    stopSpeaking();
    this.disposed = true;
    this.listeners.clear();
  }
}
