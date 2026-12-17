// Root: works out who is signed in, then routes. Signed out, every address
// shows the sign-in page (spec A1); before the notice is accepted, every
// address shows the notice (A4).
import { useCallback, useEffect, useState } from 'preact/hooks';
import { api, ApiError, isAdmin, isStaff, type Me } from './api.ts';
import { ErrorBox, Link, Loading } from './components.tsx';
import { match, navigate, usePath } from './router.ts';
import { SessionContext, type Session } from './session.ts';
import { SignIn } from './screens/signin.tsx';
import { Notice } from './screens/notice.tsx';
import { Setup } from './screens/setup.tsx';
import { Live } from './screens/live.tsx';
import { ReportWithSelfRating } from './screens/report/self-rating.tsx';
import { History } from './screens/history.tsx';
import { Watch } from './screens/watch.tsx';
import { Team } from './screens/team.tsx';
import { Help } from './screens/help.tsx';
import { SharedReport } from './screens/shared-report.tsx';
import { Dev } from './screens/dev.tsx';
import { EvalScreen } from './screens/eval.tsx';

type Load = { kind: 'loading' } | { kind: 'signed_out' } | { kind: 'error'; message: string } | { kind: 'ok'; me: Me };

export function App() {
  const path = usePath();
  const [load, setLoad] = useState<Load>({ kind: 'loading' });

  const refresh = useCallback(async () => {
    try {
      setLoad({ kind: 'ok', me: await api.me() });
    } catch (e) {
      if (e instanceof ApiError && e.code === 'unauthenticated') setLoad({ kind: 'signed_out' });
      else setLoad({ kind: 'error', message: e instanceof Error ? e.message : 'Could not load.' });
    }
  }, []);

  useEffect(() => { void refresh(); }, [refresh]);

  const signOut = useCallback(async () => {
    await api.signOut().catch(() => {});
    setLoad({ kind: 'signed_out' });
    navigate('/', { replace: true });
  }, []);

  // A shared link and the sample need no account: they show before (and whatever) /api/me says.
  const shared = match('/share/:token', path);
  const me0 = load.kind === 'ok' ? load.me : undefined;
  if (shared) return <Shell me={me0} onSignOut={signOut}><SharedReport source={{ token: shared.token! }} /></Shell>;
  if (path === '/sample-report') return <Shell me={me0} onSignOut={signOut}><SharedReport source={{ sample: true }} /></Shell>;
  if (load.kind === 'loading') return <Shell><Loading /></Shell>;
  if (load.kind === 'error') return <Shell><ErrorBox message={load.message} onRetry={() => void refresh()} /></Shell>;
  if (path === '/help') return <Shell me={load.kind === 'ok' ? load.me : undefined} onSignOut={signOut}><Help /></Shell>;
  if (load.kind === 'signed_out') return <Shell><SignIn onSignedIn={refresh} /></Shell>;

  const session: Session = { me: load.me, refresh, signOut };
  let screen;
  let p: Record<string, string> | null;
  if (!load.me.account.noticeAcceptedAt) screen = <Notice />;
  else if (path === '/' || path === '/setup') screen = <Setup />;
  else if ((p = match('/interviews/:id/live', path))) screen = <Live id={p.id!} />;
  else if ((p = match('/interviews/:id/watch', path))) screen = <Watch id={p.id!} />;
  else if ((p = match('/interviews/:id', path))) screen = <ReportWithSelfRating id={p.id!} />;
  else if (path === '/history') screen = <History />;
  else if (path === '/dev') screen = <Dev />;
  else if (path === '/eval') screen = isAdmin(load.me.account) ? <EvalScreen /> : <NotFound />;
  else if (path === '/team') screen = isStaff(load.me.account) ? <Team /> : <NotFound />;
  else screen = <NotFound />;

  return (
    <SessionContext.Provider value={session}>
      <Shell me={load.me} onSignOut={signOut}>{screen}</Shell>
    </SessionContext.Provider>
  );
}

function Shell(props: { me?: Me; onSignOut?: () => void; children: preact.ComponentChildren }) {
  const path = usePath();
  const me = props.me;
  const ready = !!me?.account.noticeAcceptedAt;
  const cur = (p: string) => (path === p ? 'page' : undefined);
  return (
    <>
      <header class={`topbar ${me ? 'topbar-in' : ''}`}>
        <Link to="/" class="brand">
          <span class="brand-mark" aria-hidden="true"><i /><i /><i /><i /></span>
          <span class="brand-name">Interview Simulator</span>
        </Link>
        {me && (
          <nav class="nav" aria-label="Main">
            {ready && <Link to="/history" aria-current={cur('/history')}>History</Link>}
            {ready && isStaff(me.account) && <Link to="/team" aria-current={cur('/team')}>Team view</Link>}
            {ready && isAdmin(me.account) && <Link to="/eval" aria-current={cur('/eval')}>Evals</Link>}
            <Link to="/help" aria-current={cur('/help')}>Help</Link>
            {ready && me.account.dev && <Link to="/dev" aria-current={cur('/dev')}><span class="dev-badge">DEV</span></Link>}
            {ready && path !== '/' && path !== '/setup' && <Link to="/" class="nav-cta">New<span class="nav-long"> interview</span></Link>}
            <span class="nav-user" title={me.account.email}>
              <span class="avatar" aria-hidden="true">{initials(me.account.name || me.account.email)}</span>
              {me.account.name}
            </span>
            <button class="btn-link" onClick={props.onSignOut}>Sign out</button>
          </nav>
        )}
        {!me && (path === '/help' || path === '/sample-report' || path.startsWith('/share/')) && <nav class="nav"><Link to="/" class="nav-cta">Sign in</Link></nav>}
      </header>
      <main class="main">{props.children}</main>
    </>
  );
}

const initials = (name: string) =>
  name.split(/[\s@._-]+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join('') || '?';

function NotFound() {
  return (
    <div class="card narrow">
      <h1>Not found</h1>
      <p>There is nothing at this address, or it isn't yours to open.</p>
      <p><Link to="/" class="btn btn-primary">Go to New interview</Link></p>
    </div>
  );
}
