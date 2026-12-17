// One closed line under the role on setup: paste a job posting, and some of the
// questions aim at what it asks for. A link to it works too: the server opens
// the page and reads the posting out of it. It is read on the server as soon as it is
// pasted, and only the skills come back: the text is not saved with the interview (the AI call log has it for 90 days).
import { useRef, useState } from 'preact/hooks';
import { type CompetencyExtraction, MAX_POSTING_CHARS, MIN_POSTING_CHARS, postingLink } from '@isim/core';
import { api, ApiError } from '../api.ts';
import { Spinner } from '../components.tsx';

const UNREADABLE = 'We could not read this posting. You can still start without it.';

/**
 * `value` is what Start sends: null until a posting was read. `onReading` tells
 * setup to hold Start meanwhile, so a pasted posting is never silently left out.
 */
export function PostingBox(props: {
  value: CompetencyExtraction | null; reading: boolean;
  onChange: (v: CompetencyExtraction | null) => void; onReading: (reading: boolean) => void;
}) {
  const { value, reading } = props;
  const [open, setOpen] = useState(false);
  const [posting, setPosting] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  /** The text being read is a link, so the wait says it is opening a page. */
  const [linkHost, setLinkHost] = useState<string | null>(null);
  /** The text last sent, so leaving the box does not read it twice. */
  const sent = useRef('');
  /** Goes up whenever the text changes: a reply to older text is dropped. */
  const turn = useRef(0);

  const edit = (text: string) => {
    turn.current++;
    sent.current = '';
    setPosting(text);
    setProblem(null);
    props.onChange(null);
    props.onReading(false);
  };

  const read = async (raw: string) => {
    const text = raw.trim();
    if (!text || text === sent.current) return;
    const link = postingLink(text);
    if (!link && text.length < MIN_POSTING_CHARS) {
      setProblem('That is too short to be a job posting. Paste more of it, or a link to it, or start without it.');
      return;
    }
    sent.current = text;
    const mine = ++turn.current;
    setProblem(null);
    setLinkHost(link ? link.hostname.replace(/^www\./, '') : null);
    props.onReading(true);
    let out: CompetencyExtraction | null = null;
    let failed: string | null = null;
    try {
      out = await api.readPosting(text);
      if (!out.competencies.length) failed = UNREADABLE;
    } catch (e) {
      failed = e instanceof ApiError ? e.message : UNREADABLE;
    }
    if (mine !== turn.current) return;
    // A posting that only gave its job title still helps with that.
    props.onChange(out);
    setProblem(failed);
    props.onReading(false);
  };

  const skills = value?.competencies ?? [];
  return (
    <div class="posting">
      <button type="button" class="btn-link posting-toggle" aria-expanded={open} onClick={() => setOpen(!open)}>
        {skills.length ? 'Job posting added' : 'Have a job posting? Paste it or its link'}
      </button>

      {open && (
        <div class="posting-body">
          <textarea rows={5} maxLength={MAX_POSTING_CHARS} value={posting} aria-label="Job posting"
            placeholder="Paste the job posting here, or a link to it"
            onInput={(e) => edit((e.target as HTMLTextAreaElement).value)}
            onPaste={(e) => { const box = e.currentTarget as HTMLTextAreaElement; setTimeout(() => void read(box.value)); }}
            onBlur={(e) => void read((e.target as HTMLTextAreaElement).value)} />
          <div class="small" role="status">
            {reading ? <><Spinner /> {linkHost ? `Opening ${linkHost} and reading what the job asks for…` : 'Reading what the job asks for…'}</>
              : problem ? problem
              : skills.length ? (
                <>
                  Some of your questions will be about these, and your report will say how each one came through. In Practice you can choose which, under Kinds of questions:
                  <ul class="posting-skills">{skills.map((c) => <li key={c}>{c}</li>)}</ul>
                </>
              ) : <span class="muted">Some of your questions will be about what the job asks for.</span>}
          </div>
          {(posting || value) && <button type="button" class="btn-link small" onClick={() => edit('')}>Remove the posting</button>}
        </div>
      )}
    </div>
  );
}
