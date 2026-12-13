// Dev mode: testing switches for this session. Reached by typing the dev
// password (a server secret) in Target role. Every change is saved at once.
import { Fragment } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { api, ApiError, type DevInfo, type DevSettings } from '../api.ts';
import { ErrorBox, Link, Loading } from '../components.tsx';
import { duration, time } from '../lib/format.ts';
import { navigate } from '../router.ts';
import { useSession } from '../session.ts';

export function Dev() {
  const { me, refresh } = useSession();
  const [info, setInfo] = useState<DevInfo | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  useEffect(() => {
    if (!saved) return;
    const t = setTimeout(() => setSaved(false), 1200);
    return () => clearTimeout(t);
  }, [saved]);

  const load = async () => {
    try {
      setInfo(await api.devInfo());
      setError(null);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Could not load dev mode.');
    }
  };
  useEffect(() => { void load(); }, []);

  if (!me.account.dev) {
    return (
      <div class="card narrow">
        <h1>Dev mode is off</h1>
        <p>Type the dev password in <strong>Target role</strong> on the New interview page and press Enter.</p>
        <p><Link to="/" class="btn btn-primary">Go to New interview</Link></p>
      </div>
    );
  }
  if (error) return <ErrorBox message={error} onRetry={() => void load()} />;
  if (!info) return <Loading />;

  const s = info.settings;
  const save = async (patch: Partial<DevSettings>) => {
    try {
      await api.devSave(patch);
      await Promise.all([refresh(), load()]);
      setSaved(true);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Could not save.');
    }
  };
  const numberOrNull = (v: string) => (v.trim() === '' ? null : Math.round(Number(v)));

  return (
    <div class="dev">
      <h1>Dev mode <span class="dev-badge">on</span> {saved && <span class="ok small" role="status">Saved</span>}</h1>
      <p class="muted">These switches apply to this browser session only and are kept until you sign out or exit dev mode.</p>

      <div class="card">
        <h2>Switches</h2>
        <fieldset class="field">
          <legend class="field-label">See the app as</legend>
          <div class="choice-row">
            {(['staff', 'user'] as const).map((v) => (
              <label key={v} class={`choice ${s.viewAs === v ? 'choice-on' : ''}`}>
                <input type="radio" name="viewAs" checked={s.viewAs === v} onChange={() => void save({ viewAs: v })} />
                <strong>{v === 'staff' ? 'Team / instructor' : 'Student'}</strong>
                <span class="muted small">{v === 'staff' ? 'Team view, every interview, traces, grading, export.' : 'Only your own interviews, as a student sees them.'}</span>
              </label>
            ))}
          </div>
        </fieldset>

        <label class="dev-check"><input type="checkbox" checked={s.noCap} onChange={(e) => void save({ noCap: (e.target as HTMLInputElement).checked })} />
          No daily limit <span class="muted small">(turn off, as a student, to test the questions-a-day limit)</span></label>
        <label class="dev-check"><input type="checkbox" checked={s.skipMicCheck} onChange={(e) => void save({ skipMicCheck: (e.target as HTMLInputElement).checked })} />
          Allow Start without the microphone check</label>

        <div class="dev-grid">
          <label class="field">
            <span class="field-label">Answer time limit (seconds)</span>
            <input type="number" min={5} max={600} placeholder="none" value={s.maxAnswerSec ?? ''}
              onChange={(e) => void save({ maxAnswerSec: numberOrNull((e.target as HTMLInputElement).value) })} />
            <span class="muted small">Now {duration(info.limits.maxAnswerMs)}, warning at {duration(info.limits.warnAtMs)}. Empty = the normal 10:00.</span>
          </label>
          <label class="field">
            <span class="field-label">Main questions per interview</span>
            <input type="number" min={1} max={10} placeholder="as chosen" value={s.mainQuestions ?? ''}
              onChange={(e) => void save({ mainQuestions: numberOrNull((e.target as HTMLInputElement).value) })} />
            <span class="muted small">Empty = the number picked on the setup screen. Follow-ups still come.</span>
          </label>
          <label class="field">
            <span class="field-label">Make an AI step fail</span>
            <select value={s.fail} onChange={(e) => void save({ fail: (e.target as HTMLSelectElement).value as DevSettings['fail'] })}>
              <option value="none">Nothing fails</option>
              <option value="interviewer">Interviewer (questions)</option>
              <option value="transcription">Transcription</option>
              <option value="report">Report</option>
            </select>
            <span class="muted small">Fails every try, so the retry and the "failed" path run for real.</span>
          </label>
        </div>
      </div>

      <div class="card">
        <h2>Actions</h2>
        <div class="dev-actions">
          <Link to="/" class="btn btn-primary">New interview</Link>
          {s.viewAs === 'staff' && <Link to="/team" class="btn">Team view</Link>}
          <button class="btn" onClick={async () => { await api.devResetNotice(); await refresh(); navigate('/'); }}>Show the recording notice again</button>
          <button class="btn btn-danger" onClick={async () => { await api.devExit(); await refresh(); navigate('/'); }}>Exit dev mode</button>
        </div>
      </div>

      <div class="card">
        <h2>This account</h2>
        <dl class="dev-kv">
          <dt>Email</dt><dd>{info.account.email}</dd>
          <dt>Real role</dt><dd>{info.account.role}</dd>
          <dt>Account id</dt><dd><code>{info.account.id}</code></dd>
          <dt>Notice accepted</dt><dd>{info.account.noticeAcceptedAt ?? 'no'}</dd>
          <dt>Questions today</dt><dd>{info.cap.used} of {info.cap.limit}{info.cap.held > 0 ? `, ${info.cap.held} held` : ''}{info.cap.exempt ? ' (no limit now)' : ''}; resets {time(info.cap.resetsAt)}</dd>
          <dt>Your interviews</dt><dd>{info.counts.mine} (all accounts: {info.counts.interviews} interviews, {info.counts.accounts} accounts)</dd>
        </dl>
      </div>

      <div class="card">
        <h2>Server</h2>
        <dl class="dev-kv">
          {Object.entries(info.server.strategies).map(([k, v]) => <Fragment key={`s-${k}`}><dt>{k}</dt><dd><code>{v}</code></dd></Fragment>)}
          <dt>Server speech</dt><dd>{info.server.serverTts ? 'on' : 'off (browser speaks)'}</dd>
          <dt>Keeps fillers</dt><dd>{info.server.sttKeepsFillers ? 'yes' : 'no'}</dd>
          <dt>Sign-in</dt><dd>{[info.server.googleSignIn && 'Google', info.server.devSignIn && 'dev email'].filter(Boolean).join(', ') || 'none'}</dd>
          <dt>Public URL</dt><dd>{info.server.publicUrl ?? '(from request)'}</dd>
          {Object.entries(info.server.simulator).map(([k, v]) => <Fragment key={`c-${k}`}><dt>{k}</dt><dd><code>{String(v)}</code></dd></Fragment>)}
          <dt>Variables set</dt><dd>{info.server.envKeys.map((k) => <code key={k} class="dev-tag">{k}</code>)}</dd>
        </dl>
      </div>
    </div>
  );
}
