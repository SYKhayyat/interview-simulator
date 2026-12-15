import { useEffect, useState } from 'preact/hooks';
import { api, ApiError, type NewShare, type ShareListing } from '../api.ts';
import { SHARE_DAYS_DEFAULT, SHARE_DAYS_MAX } from '@isim/core';
import { dateTime } from '../lib/format.ts';

/**
 * The owner's share-and-print panel (idea 12). Creating a link is a consent step:
 * it says exactly what the reader will see. Audio is never included and only a
 * first name and role are shown. The token is shown once — only its hash is kept.
 */
export function SharePanel(props: { id: string }) {
  const [open, setOpen] = useState(false);
  const [days, setDays] = useState(SHARE_DAYS_DEFAULT);
  const [created, setCreated] = useState<NewShare | null>(null);
  const [shares, setShares] = useState<ShareListing[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const load = () => api.shares().then((r) => setShares(r.shares)).catch(() => setShares([]));
  useEffect(() => { if (open) void load(); }, [open]);

  // Open every answer before printing so the whole report is on the page, and put
  // them back afterwards. The print stylesheet hides the chrome around it.
  useEffect(() => {
    const reopened: Element[] = [];
    const before = () => {
      reopened.length = 0;
      document.querySelectorAll('details.answer:not([open])').forEach((d) => { d.setAttribute('open', ''); reopened.push(d); });
    };
    const after = () => { reopened.forEach((d) => d.removeAttribute('open')); reopened.length = 0; };
    window.addEventListener('beforeprint', before);
    window.addEventListener('afterprint', after);
    return () => { window.removeEventListener('beforeprint', before); window.removeEventListener('afterprint', after); };
  }, []);

  const create = async () => {
    setBusy(true); setError(null);
    try {
      setCreated(await api.createShare(props.id, days));
      void load();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Could not create the link.');
    } finally {
      setBusy(false);
    }
  };

  const revoke = async (id: string) => {
    setError(null);
    try { await api.revokeShare(id); void load(); } catch (e) { setError(e instanceof ApiError ? e.message : 'Could not revoke the link.'); }
  };

  const copy = async (url: string) => {
    try { await navigator.clipboard.writeText(url); setCopied(true); setTimeout(() => setCopied(false), 2000); } catch { /* ignore */ }
  };

  return (
    <section class="card share-panel">
      <div class="share-bar">
        <h2 style={{ margin: 0 }}>Share or print</h2>
        <div class="share-actions">
          <button class="btn btn-sm" onClick={() => window.print()}>Print</button>
          <button class="btn btn-sm" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? 'Hide' : 'Share with a mentor'}</button>
        </div>
      </div>

      {open && (
        <div class="share-body">
          {created ? (
            <div class="alert" role="status">
              <p><strong>Your link is ready. Copy it now — it is not stored, so it cannot be shown again.</strong></p>
              <p class="share-url"><code>{created.url}</code></p>
              <div class="share-actions">
                <button class="btn btn-sm" onClick={() => void copy(`${location.origin}${created.url}`)}>{copied ? '✓ Copied' : 'Copy link'}</button>
                <button class="btn btn-sm btn-quiet" onClick={() => setCreated(null)}>Done</button>
              </div>
            </div>
          ) : (
            <>
              <p class="small">
                A read-only link opens this report for anyone who has it, with no sign-in. The reader sees your
                <strong> first name</strong> and the <strong>role</strong> you practised for, plus the report itself —
                the verdict, what to work on, a stronger answer, and each answer's coaching, quotes and key measures.
                They never see your email, your recording, ids, costs or grades.
              </p>
              <div class="share-days">
                <label class="small" htmlFor="share-days">Link lifetime (days, {SHARE_DAYS_MAX} at most)</label>
                <input id="share-days" type="number" min={1} max={SHARE_DAYS_MAX} value={days}
                  onInput={(e) => setDays(Math.max(1, Math.min(SHARE_DAYS_MAX, Number((e.target as HTMLInputElement).value) || SHARE_DAYS_DEFAULT)))} />
                <button class="btn btn-sm btn-primary" disabled={busy} onClick={() => void create()}>Create link</button>
              </div>
            </>
          )}

          {shares && shares.length > 0 && (
            <div class="share-list">
              <h3 class="small">Your links</h3>
              <ul>
                {shares.map((s) => (
                  <li key={s.id} class="small">
                    {s.targetRole ?? 'Interview'} · created {dateTime(s.createdAt)} ·{' '}
                    {s.revokedAt ? <>revoked</> : s.active ? <>expires {dateTime(s.expiresAt)}</> : <>expired</>}
                    {s.active && <button class="btn-link danger" onClick={() => void revoke(s.id)}>Revoke</button>}
                  </li>
                ))}
              </ul>
            </div>
          )}
          {error && <p class="error-text small" role="alert">{error}</p>}
        </div>
      )}
    </section>
  );
}