// Browser media: microphone, level meter, recording, speech out, live
// transcript. Each piece degrades on its own: no live transcript still
// records, no speech voice still shows the question.
import { claim, release, silence, type Sound } from '@isim/core';
import { findLostAudio, normalize, type Span } from '@isim/core/lost-audio';
import { packPitch, trackPitch } from '@isim/core/prosody';
import { encodeWav } from '@isim/core/wav';
import type { PitchTrack } from '@isim/core';

export interface Support {
  /** Can record at all (required). */
  record: boolean;
  /** Live transcript preview (optional). */
  liveTranscript: boolean;
  /** Browser voice for questions (optional). */
  speech: boolean;
  secure: boolean;
}

export function support(): Support {
  const w = window as unknown as Record<string, unknown>;
  return {
    record: !!navigator.mediaDevices?.getUserMedia && typeof MediaRecorder !== 'undefined',
    liveTranscript: !!(w.SpeechRecognition || w.webkitSpeechRecognition),
    speech: 'speechSynthesis' in window,
    secure: window.isSecureContext,
  };
}

// ---- Microphone (one stream for the whole session) -----------------------

export type MicProblem = 'blocked' | 'missing' | 'in_use' | 'insecure' | 'unsupported' | 'unknown';

export class MicError extends Error {
  constructor(readonly problem: MicProblem, message: string) { super(message); }
}

let stream: MediaStream | null = null;

export async function microphone(): Promise<MediaStream> {
  if (stream && stream.getAudioTracks().some((t) => t.readyState === 'live')) return stream;
  if (!window.isSecureContext) throw new MicError('insecure', 'The microphone only works over HTTPS.');
  if (!navigator.mediaDevices?.getUserMedia) throw new MicError('unsupported', 'This browser cannot record audio.');
  try {
    // The voice as the microphone hears it. The browser's call processing cut
    // whole stretches of a candidate's answers to exact silence (it took quiet
    // speech for echo or noise), and its gain control turns the system's
    // microphone volume down. Nothing plays while we record, so there is no echo
    // to cancel; levels are evened out after recording instead.
    stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
    return stream;
  } catch (e) {
    const name = (e as DOMException)?.name;
    if (name === 'NotAllowedError' || name === 'SecurityError') throw new MicError('blocked', 'Microphone access is blocked.');
    if (name === 'NotFoundError' || name === 'OverconstrainedError') throw new MicError('missing', 'No microphone was found.');
    if (name === 'NotReadableError' || name === 'AbortError') throw new MicError('in_use', 'The microphone is in use by another app.');
    throw new MicError('unknown', `The microphone could not start (${name ?? 'unknown error'}).`);
  }
}

export function releaseMicrophone(): void {
  stream?.getTracks().forEach((t) => t.stop());
  stream = null;
}

/**
 * Calls `onLevel` (0..1) about 12 times a second until stopped, with the peak
 * of the frames since the last call: enough for a meter and a "heard you"
 * check, without re-rendering the caller every frame (AUDIT 2.5).
 */
export function levelMeter(s: MediaStream, onLevel: (level: number) => void, everyMs = 80): () => void {
  const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  const ctx = new Ctx();
  const src = ctx.createMediaStreamSource(s);
  const analyser = ctx.createAnalyser();
  analyser.fftSize = 512;
  src.connect(analyser);
  const buf = new Uint8Array(analyser.fftSize);
  let raf = 0;
  let peak = 0;
  let last = 0;
  const tick = (now: number) => {
    analyser.getByteTimeDomainData(buf);
    let sum = 0;
    for (const v of buf) { const x = (v - 128) / 128; sum += x * x; }
    peak = Math.max(peak, Math.min(1, Math.sqrt(sum / buf.length) * 4));
    if (now - last >= everyMs) {
      onLevel(peak);
      peak = 0;
      last = now;
    }
    raf = requestAnimationFrame(tick);
  };
  void ctx.resume().then(() => { raf = requestAnimationFrame(tick); });
  return () => { cancelAnimationFrame(raf); src.disconnect(); void ctx.close(); };
}

// ---- Recording -------------------------------------------------------------

function pickMime(): string {
  for (const m of ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus']) {
    if (MediaRecorder.isTypeSupported?.(m)) return m;
  }
  return '';
}

export interface Recording { blob: Blob; ms: number }

export class Recorder {
  private rec: MediaRecorder | null = null;
  private chunks: Blob[] = [];
  private startedAt = 0;
  /** When the current pause began, and the total of the earlier ones. */
  private pausedAt: number | null = null;
  private pausedMs = 0;

  /** `onLost` is called when the recording ends by itself: a call took the microphone, or it was unplugged. */
  start(s: MediaStream, onLost?: () => void): void {
    const mime = pickMime();
    this.chunks = [];
    this.rec = new MediaRecorder(s, mime ? { mimeType: mime, audioBitsPerSecond: 48_000 } : undefined);
    this.rec.ondataavailable = (e) => { if (e.data.size) this.chunks.push(e.data); };
    // stop() and cancel() replace this, so it only runs when neither was called.
    // What was recorded up to here is kept, and the clock stops with it.
    this.rec.onstop = () => {
      this.pausedAt ??= performance.now();
      onLost?.();
    };
    this.rec.start(1000);
    this.startedAt = performance.now();
    this.pausedAt = null;
    this.pausedMs = 0;
  }

  /** Recorded time: pauses are neither counted nor in the recording. */
  get elapsedMs(): number { return this.rec ? (this.pausedAt ?? performance.now()) - this.startedAt - this.pausedMs : 0; }

  pause(): void {
    if (this.rec?.state !== 'recording') return;
    this.rec.pause();
    this.pausedAt = performance.now();
  }

  resume(): void {
    if (this.rec?.state !== 'paused' || this.pausedAt === null) return;
    this.rec.resume();
    this.pausedMs += performance.now() - this.pausedAt;
    this.pausedAt = null;
  }

  stop(): Promise<Recording> {
    const rec = this.rec;
    if (!rec) return Promise.reject(new Error('Not recording.'));
    const ms = this.elapsedMs;
    this.rec = null;
    return new Promise((resolve) => {
      rec.onstop = () => resolve({ blob: new Blob(this.chunks, { type: rec.mimeType || 'audio/webm' }), ms });
      if (rec.state !== 'inactive') rec.stop(); else rec.onstop(new Event('stop'));
    });
  }

  cancel(): void {
    if (this.rec && this.rec.state !== 'inactive') { this.rec.onstop = null; this.rec.stop(); }
    this.rec = null;
  }
}

// ---- Speech out ------------------------------------------------------------

let voice: SpeechSynthesisVoice | null = null;
function pickVoice(): SpeechSynthesisVoice | null {
  if (voice) return voice;
  const voices = speechSynthesis.getVoices().filter((v) => v.lang.startsWith('en'));
  voice = voices.find((v) => /natural|neural|google us|samantha|aria|jenny/i.test(v.name)) ?? voices.find((v) => v.lang === 'en-US') ?? voices[0] ?? null;
  return voice;
}
if (typeof speechSynthesis !== 'undefined') speechSynthesis.onvoiceschanged = () => { voice = null; pickVoice(); };

export interface SpeakOptions {
  serverUrl?: string;
  /** That address already loading (see prepareVoice), so the sound starts at once. */
  prepared?: PreparedVoice;
  /** Called once, when the voice can actually be heard. */
  onStart?: () => void;
}

/** A voice being fetched and not yet heard. */
export interface PreparedVoice {
  el: HTMLAudioElement;
  /** Stops fetching it: nobody is going to hear it. */
  discard(): void;
}

/** Starts fetching a spoken line without taking the voice channel, while something else is still being said. */
export function prepareVoice(url: string): PreparedVoice {
  const el = new Audio(url);
  el.preload = 'auto';
  el.load();
  return { el, discard: () => { el.removeAttribute('src'); el.load(); } };
}

/**
 * Speaks text and resolves when done, using the server voice if given and the
 * browser's own voice if there is none or it fails. Never rejects: a broken voice must not
 * block the interview, so it resolves after a time limit instead.
 *
 * The sound takes the interviewer's voice channel (see @isim/core), so starting a
 * question stops an acknowledgement that is still audible, and the other way
 * round, without either caller knowing about the other.
 */
export function speak(text: string, opts: SpeakOptions = {}): Promise<{ ok: boolean }> {
  const limit = 4000 + text.length * 90;
  return new Promise((resolve) => {
    let settled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    // What stopping this particular sound means; set below, once it is made.
    let stopNow = () => {};
    const sound: Sound = { stop: () => stopNow() };
    const done = (ok: boolean) => {
      if (settled) return;
      settled = true;
      if (timer !== undefined) clearTimeout(timer);
      release(sound);
      resolve({ ok });
    };
    // Too long to be a voice at all: stop it, but say that it failed, so the
    // question is shown in writing rather than lost. The failure goes first:
    // stopping a sound otherwise counts as having spoken it.
    const expire = () => {
      done(false);
      stopNow();
    };
    // One voice at a time: this stops whatever was speaking before it starts.
    claim(sound);

    let heard = false;
    const onStart = () => {
      if (heard || settled) return;
      heard = true;
      opts.onStart?.();
    };

    const browserVoice = () => {
      if (typeof speechSynthesis === 'undefined') return done(false);
      speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(text);
      const v = pickVoice();
      if (v) u.voice = v;
      u.rate = 1;
      u.onstart = onStart;
      u.onend = () => done(true);
      u.onerror = () => done(false);
      // Cut short by us (Skip, End, another question): that went as asked, not wrong.
      stopNow = () => { speechSynthesis.cancel(); done(true); };
      speechSynthesis.speak(u);
    };

    if (!opts.serverUrl) {
      timer = setTimeout(expire, limit);
      return browserVoice();
    }
    // Streamed: the browser plays the audio while it is still arriving.
    let started = false;
    const el = opts.prepared?.el ?? new Audio(opts.serverUrl);
    const fallback = () => { if (!settled && !started) browserVoice(); };
    stopNow = () => { el.pause(); done(true); };
    el.onplaying = () => { started = true; onStart(); };
    el.onended = () => done(true);
    el.onerror = () => (started ? done(false) : fallback());
    timer = setTimeout(expire, limit);
    el.play().catch(fallback);
  });
}

/** Stops whatever the interviewer is saying, however it is being said. */
export function stopSpeaking(): void {
  silence();
}

// ---- Live transcript (preview only; the server transcript is the record) ---

interface SR {
  continuous: boolean; interimResults: boolean; lang: string;
  onresult: ((e: { resultIndex: number; results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> }) => void) | null;
  onend: (() => void) | null; onerror: ((e: { error: string }) => void) | null;
  start(): void; stop(): void; abort(): void;
}

/**
 * Continuous recognition that restarts itself: browsers stop listening after
 * a silence, and a pause must never lose the rest of the answer (spec I2).
 */
export class LiveTranscript {
  private sr: SR | null = null;
  private finalText = '';
  private interim = '';
  private running = false;

  /** `onFail` is called when the browser has the API but cannot recognize anything. */
  constructor(private readonly onText: (text: string) => void, private readonly onFail: () => void) {}

  /** `keepText` carries on from what was heard before a pause. */
  start(keepText = false): boolean {
    const w = window as unknown as Record<string, new () => SR>;
    const Ctor = w.SpeechRecognition || w.webkitSpeechRecognition;
    if (!Ctor) return false;
    if (!keepText) this.finalText = '';
    this.interim = '';
    this.running = true;
    const sr = new Ctor();
    sr.continuous = true;
    sr.interimResults = true;
    sr.lang = 'en-US';
    sr.onresult = (e) => {
      let interim = '';
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const r = e.results[i]!;
        if (r.isFinal) this.finalText += `${r[0]!.transcript.trim()} `;
        else interim += r[0]!.transcript;
      }
      this.interim = interim;
      this.onText((this.finalText + interim).trim());
    };
    // Silence and our own abort() are normal. Anything else (no speech service behind
    // the API, as in some Chromium-based browsers) would only restart and fail again.
    sr.onerror = (e) => {
      if (e.error === 'no-speech' || e.error === 'aborted' || !this.running) return;
      this.running = false;
      this.onFail();
    };
    sr.onend = () => { if (this.running) { try { sr.start(); } catch { /* already started */ } } };
    this.sr = sr;
    try { sr.start(); } catch { return false; }
    return true;
  }

  stop(): void {
    this.running = false;
    // Aborting drops words that were not final yet; keep them for a resume.
    if (this.interim) this.finalText += `${this.interim.trim()} `;
    this.interim = '';
    if (this.sr) this.sr.onresult = null;
    try { this.sr?.abort(); } catch { /* ignore */ }
    this.sr = null;
  }
}

/**
 * A recording as a WAV the browser can play properly. What MediaRecorder writes
 * has no duration and no seek index, so the player shows no length and cannot
 * jump to a moment, and some browsers will not play it at all.
 */
export async function playable(url: string): Promise<Blob> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`audio ${res.status}`);
  // 24 kHz keeps speech clear at about 3 MB a minute.
  const audio = await new OfflineAudioContext(1, 1, 24_000).decodeAudioData(await res.arrayBuffer());
  return new Blob([encodeWav(normalize(audio.getChannelData(0)), audio.sampleRate)], { type: 'audio/wav' });
}

/** A recording decoded to 8 kHz mono, for the checks below; null when the browser cannot decode it. */
export async function decodeRecording(blob: Blob): Promise<AudioBuffer | null> {
  try {
    // Decoding into a context at 8 kHz resamples the recording on the way.
    return await new OfflineAudioContext(1, 1, 8000).decodeAudioData(await blob.arrayBuffer());
  } catch {
    return null;
  }
}

/** Where the microphone sent nothing at all (see findLostAudio). */
export function lostAudioOf(audio: AudioBuffer): Span[] {
  return findLostAudio(audio.getChannelData(0), audio.sampleRate);
}

/**
 * The pitch track of a recording (a value every 20 ms), packed to send to the
 * server, which works out the prosody from it.
 */
export function pitchOf(audio: AudioBuffer): PitchTrack {
  return packPitch(trackPitch(normalize(audio.getChannelData(0)), audio.sampleRate));
}
