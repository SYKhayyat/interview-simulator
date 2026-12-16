// The voice warm-up: a short read-aloud, measured once, kept as this account's
// own baseline. Reports compare the person with themselves instead of with a
// stranger's idea of a good voice — which is the only fair comparison for
// someone speaking their second language. The recording is decoded in the page
// and never uploaded; only the figure goes.
import { useEffect, useRef, useState } from 'preact/hooks';
import { pitchRangeOfTrack } from '@isim/core';
import { pitchWords } from '@isim/core/prosody';
import { api, ApiError } from '../api.ts';
import { ErrorBox, Link, Spinner } from '../components.tsx';
import { decodeRecording, microphone, MicError, pitchOf, Recorder, releaseMicrophone, support } from '../lib/media.ts';
import { useSession } from '../session.ts';

/** Long enough to have phrases in it, short enough that nobody minds saying it. */
const SECONDS = 15;

/** Neutral sentences with a question and a list in them, so the voice has to move. */
const PASSAGE = 'Good morning. I have been working on a small data project for about six months, and I enjoy it. '
  + 'What made the difference? Two things: a patient team, and a problem I could not stop thinking about.';

type Phase = 'idle' | 'recording' | 'measuring' | 'done' | 'error';

export function VoiceWarmUp() {
  const { me, refresh } = useSession();
  const [phase, setPhase] = useState<Phase>('idle');
  const [left, setLeft] = useState(SECONDS);
  const [measured, setMeasured] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const recorder = useRef(new Recorder());
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);
  const saved = me.account.warmup ?? null;

  useEffect(() => () => {
    if (timer.current) clearInterval(timer.current);
    recorder.current.cancel();
    releaseMicrophone();
  }, []);

  const measure = async () => {
    if (timer.current) clearInterval(timer.current);
    setPhase('measuring');
    const rec = await recorder.current.stop();
    const audio = await decodeRecording(rec.blob);
    releaseMicrophone();
    const local = audio ? pitchRangeOfTrack(pitchOf(audio)) : null;
    if (!audio || local === null) {
      setError('There was not enough of your voice in that recording to measure. Try reading the whole passage.');
      setPhase('error');
      return;
    }
    try {
      const { warmup } = await api.saveWarmup(pitchOf(audio));
      setMeasured(warmup?.pitchRangeST ?? local);
      setPhase('done');
      // The reports read the baseline from the session.
      void refresh();
    } catch (e) {
      // The number is still worth showing: it just was not kept.
      setMeasured(local);
      setError(e instanceof ApiError ? e.message : 'The warm-up was measured but could not be saved.');
      setPhase('done');
    }
  };

  const start = async () => {
    setError(null);
    setPhase('recording');
    setLeft(SECONDS);
    try {
      const stream = await microphone();
      recorder.current.start(stream);
    } catch (e) {
      setError(e instanceof MicError ? e.message : 'The microphone could not start.');
      setPhase('error');
      return;
    }
    timer.current = setInterval(() => {
      setLeft((n) => {
        if (n <= 1) { void measure(); return 0; }
        return n - 1;
      });
    }, 1000);
  };

  if (!support().record) {
    return (
      <div class="narrow">
        <div class="card">
          <h1>Warm up your voice</h1>
          <p>This browser cannot record sound, so the warm-up needs another browser (Chrome or Edge, or a phone).</p>
          <Link to="/setup" class="btn">Back to the settings</Link>
        </div>
      </div>
    );
  }

  return (
    <div class="narrow warmup-voice">
      <div class="card">
        <h1>Warm up your voice</h1>
        <p class="lead">Read this passage out loud, at the speed you would answer a question.</p>
        <p class="warmup-passage">“{PASSAGE}”</p>

        {phase === 'idle' && (
          <>
            <p class="small muted">
              It takes {SECONDS} seconds and is measured once, for a single number: how far your voice rises and falls.
              Your recording is measured in this page and never uploaded.
            </p>
            {saved && (
              <p class="small muted">
                Your baseline now: {pitchWords(saved.pitchRangeST).toLowerCase()} ({saved.pitchRangeST} semitones). A new warm-up replaces it.
              </p>
            )}
            <div class="actions">
              <button class="btn btn-primary btn-lg" onClick={() => void start()}>Record it</button>
              <Link to="/setup" class="btn btn-lg">Back to the settings</Link>
            </div>
          </>
        )}

        {phase === 'recording' && (
          <>
            <p class="warmup-clock"><span class="warmup-left" role="timer" aria-live="off">{left} s</span></p>
            <p class="small muted">Reading now. It stops on its own.</p>
            <button class="btn-link" onClick={() => void measure()}>Stop and measure</button>
          </>
        )}

        {phase === 'measuring' && <p role="status"><Spinner /> Measuring the rise and fall…</p>}

        {phase === 'done' && measured !== null && (
          <>
            <p class="lead">Your voice moved <strong>{measured} semitones</strong> a phrase: {pitchWords(measured).toLowerCase()}.</p>
            <p class="small muted">
              That is your baseline, kept with your account. A report says how a whole interview compared with it;
              a warm-up of your own is not something to beat, just something to be measured against.
            </p>
            <div class="actions">
              <Link to="/setup" class="btn btn-primary btn-lg">Back to the settings</Link>
              <button class="btn btn-lg" onClick={() => { setPhase('idle'); setMeasured(null); }}>Do it again</button>
            </div>
          </>
        )}

        {error && <ErrorBox message={error} />}
        {phase === 'error' && (
          <div class="actions">
            <button class="btn btn-primary" onClick={() => void start()}>Try again</button>
            <Link to="/setup" class="btn">Back to the settings</Link>
          </div>
        )}
      </div>
    </div>
  );
}
