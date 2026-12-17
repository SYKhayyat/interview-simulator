// Share or print a report. Only the owner sees this.
import { useEffect, useState } from 'preact/hooks';
import { ALL_SHARE_PARTS, SHARE_DAYS_DEFAULT } from '@isim/core';
import { api, ApiError, type ShareListing, type ShareParts } from '../../api.ts';
import { dateTime } from '../../lib/format.ts';

const LIFETIMES = [{ days: 1, label: '1 day' }, { days: 7, label: '7 days' }, { days: 30, label: '30 days' }];

/** What a link can carry, in the order a reader meets it. */
const PARTS: { key: keyof ShareParts; label: string }[] = [
  { key: 'scores', label: 'Scores and verdict' },
  { key: 'feedback', label: 'Feedback and coaching, with short quotes' },
  { key: 'transcripts', label: 'Full transcripts' },
  { key: 'recordings', label: 'Recordings of your voice' },
];

/** The parts as a short phrase, for the list of links. */
export function partsPhrase(p: ShareParts): string {
  const on = PARTS.filter((x) => p[x.key]).map((x) => x.label.split(',')[0]!.toLowerCase());
  return on.length ? on.join(', ') : 'the questions only';
}

/** A recording is heard with its transcript, so one ticks the other; untick the transcript and the recording goes too. */
export function withPart(p: ShareParts, key: keyof ShareParts, on: boolean): ShareParts {
  const next = { ...p, [key]: on };
  if (key === 'recordings' && on) next.transcripts = true;
  if (key === 'transcripts' && !on) next.recordings = false;
  return next;
}

/** Opens every answer for printing, so the whole report is on paper, and closes them again after. */
function useOpenAnswersWhenPrinting() {
  useEffect(() => {
    let opened: Element[] = [];
    const before = () => {
      opened = [...document.querySelectorAll('details.answer:not([open])')];
      opened.forEach((d) => d.setAttribute('open', ''));
    };
    const after = () => { opened.forEach((d) => d.removeAttribute('open')); opened = []; };
    window.addEventListener('beforeprint', before);
    window.addEventListener('afterprint', after);
    return () => { window.removeEventListener('beforeprint', before); window.removeEventListener('afterprint', after); };
  }, []);
}

export function SharePanel(props: { id: string }) {
  const [open, setOpen] = useState(false);
  const [days, setDays] = useState(SHARE_DAYS_DEFAULT);
  const [parts, setParts] = useState<ShareParts>(ALL_SHARE_PARTS);
  const [link, setLink] = useState<{ id: string; url: string } | null>(null);
  const [shares, setShares] = useState<ShareListing[]>([]);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useOpenAnswersWhenPrinting();

  /** Runs one request, then shows the links as they are now. */
  const run = async (work: () => Promise<void>, failed: string) => {
    setBusy(true);
    setError(null);
    try {
      await work();
      setShares((await api.shares(props.id)).shares.filter((s) => s.active));
    } catch (e) {
      setError(e instanceof ApiError ? e.message : failed);
    } finally {
      setBusy(false);
    }
  };

  const toggle = () => {
    setOpen(!open);
    if (!open) void run(async () => {}, 'Could not load your links.');
  };
  const create = () => run(async () => {
    const made = await api.createShare(props.id, days, parts);
    setLink({ id: made.id, url: `${location.origin}${made.url}` });
    setCopied(false);
  }, 'Could not make the link.');
  const turnOff = (id: string) => run(async () => {
    await api.revokeShare(id);
    setLink((l) => (l?.id === id ? null : l));
  }, 'Could not turn the link off.');
  const copy = () => {
    if (!link) return;
    navigator.clipboard.writeText(link.url).then(() => setCopied(true), () => setError('Could not copy. Select the link and copy it yourself.'));
  };

  return (
    <section class="card share-panel">
      <h2>Share or print this report</h2>
      <div class="actions">
        <button class="btn" aria-expanded={open} onClick={toggle}>Share a link</button>
        <button class="btn" onClick={() => window.print()}>Print</button>
      </div>
      {open && (
        <>
          <p class="small muted">
            Anyone with the link can open this report without signing in. They always see your first name, the role and the
            questions, never your email. Choose what else they get:
          </p>
          <fieldset class="share-parts">
            <legend class="sr-only">What the link shares</legend>
            {PARTS.map((x) => (
              <label key={x.key} class="check">
                <input type="checkbox" checked={parts[x.key]} onChange={(e) => setParts(withPart(parts, x.key, e.currentTarget.checked))} />
                {' '}{x.label}
              </label>
            ))}
          </fieldset>
          <div class="actions">
            <label class="small">Link works for{' '}
              <select value={days} onChange={(e) => setDays(Number(e.currentTarget.value))}>
                {LIFETIMES.map((l) => <option key={l.days} value={l.days}>{l.label}</option>)}
              </select>
            </label>
            <button class="btn btn-sm btn-primary" disabled={busy} onClick={() => void create()}>Make a link</button>
          </div>
          {link && (
            <div class="alert" role="status">
              <p>Your link is ready. Copy it now: it can't be shown again, though you can always make another.</p>
              <div class="actions share-link">
                <input readOnly aria-label="Link to this report" value={link.url} onFocus={(e) => e.currentTarget.select()} />
                <button class="btn btn-sm" onClick={copy}>{copied ? 'Copied' : 'Copy'}</button>
              </div>
            </div>
          )}
          {shares.length > 0 && (
            <ul class="share-list small">
              {shares.map((s) => (
                <li key={s.id}>
                  Link made {dateTime(s.createdAt)}, works until {dateTime(s.expiresAt)}. Shares {partsPhrase(s.parts)}.{' '}
                  <button class="btn btn-sm btn-quiet" disabled={busy} onClick={() => void turnOff(s.id)}>Turn off</button>
                </li>
              ))}
            </ul>
          )}
          {error && <p class="error-text small" role="alert">{error}</p>}
        </>
      )}
    </section>
  );
}
