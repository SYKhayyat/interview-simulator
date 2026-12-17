import { useEffect, useState } from 'preact/hooks';
import { api, ApiError } from '../api.ts';
import { ErrorBox, Link, Wave } from '../components.tsx';

export function SignIn(props: { onSignedIn: () => Promise<void> }) {
  const [cfg, setCfg] = useState<{ google: boolean; dev: boolean } | null>(null);
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(
    new URLSearchParams(location.search).get('signin') === 'failed' ? 'Google sign-in did not finish. Please try again.' : null,
  );

  useEffect(() => { api.authConfig().then(setCfg).catch(() => setCfg({ google: true, dev: false })); }, []);

  const dev = async (e: Event) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api.devSignIn(email.trim(), '');
      history.replaceState(null, '', location.pathname);
      await props.onSignedIn();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Sign-in failed.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div class="landing-wrap">
      <section class="landing">
        <div>
          <span class="eyebrow"><span class="live-dot" aria-hidden="true" />Free behavioral interview practice</span>
          <h1 class="hero-title">Walk into your next interview already warmed up.</h1>
          <p class="hero-sub">
            An AI interviewer asks you real behavioral questions out loud, follows up on what you actually said,
            and hands you a clear report: what landed, what to fix, and a stronger way to say it.
          </p>

          <div class="signin-box">
            {error && <ErrorBox message={error} />}
            {cfg?.google !== false && (
              <a class="btn btn-lg btn-google" href="/auth/google">
                <svg viewBox="0 0 48 48" width="20" height="20" aria-hidden="true">
                  <path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z" />
                  <path fill="#FF3D00" d="m6.3 14.7 6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z" />
                  <path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-7.9l-6.5 5C9.5 39.6 16.2 44 24 44z" />
                  <path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z" />
                </svg>
                Continue with Google
              </a>
            )}
            {cfg?.google === false && !cfg.dev && <ErrorBox message="Sign-in is not configured on this server yet." />}
            {cfg?.dev && (
              <form class="dev-signin" onSubmit={dev}>
                <p class="muted small">Local testing sign-in (off in production)</p>
                <div class="row">
                  <input type="email" required placeholder="any@email.test" value={email} aria-label="Email"
                    onInput={(e) => setEmail((e.target as HTMLInputElement).value)} />
                  <button class="btn" disabled={busy}>Sign in</button>
                </div>
              </form>
            )}
            <ul class="trust">
              <li>Any Google account</li>
              <li>A first answer in under 2 minutes</li>
              <li>Delete your data any time</li>
              <li><a href="/sample-report">See a whole sample report</a></li>
            </ul>
          </div>
        </div>

        <div class="preview" aria-hidden="true">
          {/* The product in one glance (idea 8): a spoken answer with its filler
              words marked and one fix beside it, before anyone signs in. */}
          <div class="preview-card">
            <div class="preview-top">
              <span class="preview-label">Your answer, marked up</span>
              <span class="speaker speaker-listening"><span class="dot" />1:12</span>
            </div>
            <p class="preview-answer">
              “<mark>So, um</mark>, we had a launch slipping by a week. <mark>Like</mark>, I took over the
              release checklist and <mark>uh</mark> we shipped on the Friday — a day early, actually.”
            </p>
            <div class="tip tip-improve"><h3>One fix</h3><p>Say “I took over” earlier — the interviewer is listening for what <em>you</em> did.</p></div>
          </div>
          <div class="preview-card">
            <div class="preview-top">
              <span class="preview-label">Question 2 of 3</span>
              <span class="speaker speaker-listening"><span class="dot" />Your turn</span>
            </div>
            <p class="preview-q">Tell me about a time you disagreed with a teammate. What did you do?</p>
            <Wave active bars={22} />
          </div>
          <div class="preview-card">
            <div class="preview-top">
              <span class="preview-label">Your report</span>
              <span class="grade grade-strong">Strong <span class="grade-score">4 / 5</span></span>
            </div>
            <div class="tip tip-good"><h3>What went well</h3><p>A clear result: you cut review time by a third.</p></div>
            <div class="tip tip-say"><h3>Try saying it like this</h3><p>“I set up a 15-minute call, and we agreed to…”</p></div>
          </div>
        </div>
      </section>

      <section class="features" aria-label="How it works">
        <div class="feature">
          <span class="feature-num">1</span>
          <h3>Pick a length and a mode</h3>
          <p>One quick question, or a full interview. Practice at your own pace, or go strict like the real thing.</p>
        </div>
        <div class="feature">
          <span class="feature-num">2</span>
          <h3>Answer out loud</h3>
          <p>The interviewer speaks each question and digs into your answers with follow-ups. Take your time; pauses are fine.</p>
        </div>
        <div class="feature">
          <span class="feature-num">3</span>
          <h3>Get a report you can act on</h3>
          <p>A score per answer, the top 3 things to fix, filler words, pace, and your recording to replay.</p>
        </div>
      </section>
      <p class="landing-foot"><Link to="/help">How it works in detail</Link> · <a href="/privacy.html">Privacy</a></p>
    </div>
  );
}
