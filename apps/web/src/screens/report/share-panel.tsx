// Share or print a report. Only the owner sees this.
import { useEffect, useState } from 'preact/hooks';
import { SHARE_DAYS_DEFAULT } from '@isim/core';
import { api, ApiError, type ShareListing } from '../../api.ts';
import { dateTime } from '../../lib/format.ts';

const LIFETIMES = [{ days: 1, label: '1 day' }, { days: 7, label: '7 days' }, { days: 30, label: '30 days' }];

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
    const made = await api.createShare(props.id, days);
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
            Anyone with the link can read this report without signing in. They see your first name, the role, your scores
            and feedback, and short quotes from your answers. They don't get your recording, full transcript or email.
          </p>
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
                  Link made {dateTime(s.createdAt)}, works until {dateTime(s.expiresAt)}{' '}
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
