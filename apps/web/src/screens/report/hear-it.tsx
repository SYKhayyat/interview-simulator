// Reading a longer sample aloud through /tts, which cuts text at 1,000
// characters (§4.2): the text goes by sentence, in the interviewer's voice,
// only when asked, and it never plays over the candidate's own recording.
import { useContext, useEffect, useRef, useState } from 'preact/hooks';
import { speechChunks } from '@isim/core';
import { api } from '../../api.ts';
import { speak, stopSpeaking } from '../../lib/media.ts';
import { SessionContext } from '../../session.ts';

const breath = (ms: number) => new Promise((r) => setTimeout(r, ms));

export function HearIt(props: { text: string; class?: string }) {
  // Someone reading a shared link is not signed in: their browser speaks.
  const session = useContext(SessionContext);
  const [state, setState] = useState<'idle' | 'playing'>('idle');
  const [error, setError] = useState<string | null>(null);
  // Set when the user presses Stop or leaves the page, so the next chunk is not started.
  const stop = useRef(false);

  useEffect(() => () => { stop.current = true; stopSpeaking(); }, []);

  const start = async () => {
    setError(null);
    stop.current = false;
    setState('playing');
    // Never over their own recording: one voice at a time.
    for (const a of Array.from(document.querySelectorAll('audio'))) a.pause();
    const chunks = speechChunks(props.text);
    const server = !!session?.me.config.serverTts;
    for (const chunk of chunks) {
      if (stop.current) break;
      // Server speech spends the daily allowance once per chunk, so the browser's
      // own voice is used when the server has none, and the sample is split only
      // as far as the route requires.
      const r = await speak(chunk, server ? { serverUrl: api.ttsUrl(chunk) } : {});
      if (!r.ok && !stop.current) {
        setError('The voice could not read it out. You can still read it above.');
        break;
      }
      if (stop.current) break;
      await breath(180);
    }
    setState('idle');
  };

  const halt = () => {
    stop.current = true;
    stopSpeaking();
    setState('idle');
  };

  return (
    <span class="hear-it">
      {state === 'idle'
        ? <button class="btn btn-sm" onClick={() => void start()}>Hear it</button>
        : <button class="btn btn-sm" onClick={halt}>Stop</button>}
      {state === 'playing' && <span class="small muted" role="status">Reading it aloud in the interviewer's voice…</span>}
      {error && <span class="small error-text" role="alert">{error}</span>}
    </span>
  );
}
