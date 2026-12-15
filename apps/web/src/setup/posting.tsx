// Setup step 1b: paste the job posting you are applying for, and the interview
// aims its questions at what the posting asks for (§4.6). The posting is read
// on the server, before Start, and only the competencies come back: the text
// itself is never stored.
import { useState } from 'preact/hooks';
import type { CompetencyExtraction } from '@isim/core';
import { api, ApiError } from '../api.ts';
import { Spinner } from '../components.tsx';

/** About 8,000 characters (MAX_POSTING_CHARS in the core). */
const MAX_POSTING_CHARS = 8000;

type State = { kind: 'idle' } | { kind: 'reading' } | { kind: 'done' } | { kind: 'error'; message: string };

/**
 * `value` is what Start will send: null until something was read, empty
 * competencies when the read failed (the interview then starts without it).
 */
export function PostingBox(props: { value: CompetencyExtraction | null; onChange: (v: CompetencyExtraction | null) => void }) {
  const [open, setOpen] = useState(false);
  const [posting, setPosting] = useState('');
  const [state, setState] = useState<State>({ kind: 'idle' });
  const value = props.value;

  const read = async () => {
    const text = posting.trim();
    if (text.length < 40) {
      setState({ kind: 'error', message: 'Paste the posting first, or leave the box closed and start without it.' });
      return;
    }
    setState({ kind: 'reading' });
    try {
      const out = await api.readPosting(text);
      props.onChange(out);
      setState({ kind: out.competencies.length ? 'done' : 'error', message: out.competencies.length ? '' : 'We could not read this posting. You can still start without it.' });
    } catch (e) {
      props.onChange({ roleTitle: null, competencies: [] });
      setState({ kind: 'error', message: e instanceof ApiError ? e.message : 'We could not read this posting. You can still start without it.' });
    }
  };

  const clear = () => {
    props.onChange(null);
    setPosting('');
    setState({ kind: 'idle' });
  };

  return (
    <div class="posting">
      <button type="button" class="btn btn-link posting-toggle" aria-expanded={open} onClick={() => setOpen(!open)}>
        {open ? '−' : '+'} I am applying for a job: aim the questions at the posting <span class="muted">(optional)</span>
      </button>

      {open && (
        <div class="posting-body">
          <label class="field">
            <span class="muted small">Paste the job posting. We read what it asks for and ask about that. Only those points are kept, not the posting.</span>
            <textarea rows={6} maxLength={MAX_POSTING_CHARS} value={posting}
              placeholder="Paste the job description here…"
              onInput={(e) => { setPosting((e.target as HTMLTextAreaElement).value); if (state.kind !== 'reading') setState({ kind: 'idle' }); }} />
          </label>
          <div class="posting-actions">
            <button type="button" class="btn" disabled={state.kind === 'reading' || !posting.trim()} onClick={() => void read()}>
              {state.kind === 'reading' ? <><Spinner /> Reading…</> : 'Read the posting'}
            </button>
            {(posting || value) && <button type="button" class="btn-link" onClick={clear}>Clear</button>}
            <span class="muted small">This takes a few seconds. If it fails, start anyway: you lose nothing.</span>
          </div>

          {state.kind === 'error' && <p class="muted small" role="status">{state.message}</p>}

          {value && value.competencies.length > 0 && (
            <div class="posting-aim" role="status">
              {value.roleTitle && <p class="small"><strong>{value.roleTitle}</strong></p>}
              <p class="small muted">Your questions will aim at:</p>
              <ul class="posting-competencies small">
                {value.competencies.map((c) => <li key={c}>{c}</li>)}
              </ul>
              <p class="muted small">Your report will say which of these your answers showed, and which never came up.</p>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
