// HTTP controllers. Each route: authenticate, parse, call one Simulator
// method, return JSON. Domain errors map to status codes in one place.
import { Hono, type Context } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import {
  type Account, DEV_DEFAULTS, type DevSettings, type GradeTarget, type RerunKind, type Repository, type Simulator, type SpeechAudio, type SpeechStream, type StartOptions, type TtsStrategy, DomainError, isDomainError, isGrader,
} from '@isim/core';
import { type GoogleConfig, type Identity, googleAuthUrl, googleIdentity, randomToken } from './auth.ts';

export interface AppDeps {
  sim: Simulator;
  repo: Repository;
  tts: TtsStrategy | null;
  sttKeepsFillers: boolean;
  google: GoogleConfig | null;
  devAuth: boolean;
  /** Public origin, e.g. https://interview.example.workers.dev. Derived from the request when absent. */
  publicUrl?: string;
  info?: Record<string, string>;
  /** Typed into Target role, unlocks dev mode for that session. Null: dev mode is off. */
  devPassword?: string | null;
  /** Names (never values) of the configuration variables that are set, for the dev page. */
  envKeys?: string[];
  /** The interview /sample-report shows, whole (SAMPLE_INTERVIEW_ID). Null: no sample. */
  sampleInterviewId?: string | null;
  /** The class key for /grader (CLASS_KEY). Null: /grader signs nobody in. */
  classKey?: string | null;
}

type Env = { Variables: { account: Account; token: string } };
/** Dev password guesses an account gets per day, counted before comparing (AUDIT 1.5). */
const DEV_GUESSES_PER_DAY = 10;
const SESSION = 'isim_session';
const STATE = 'isim_oauth_state';
const SESSION_DAYS = 30;

const STATUS: Record<string, number> = {
  unauthenticated: 401, forbidden: 403, not_found: 404, notice_required: 403, daily_cap: 429,
  empty_transcript: 422, ai_unavailable: 503, invalid: 400, conflict: 409, rate_limited: 429,
};

/** Sent on every response, the static app's included (AUDIT 3.8). */
export const CSP = [
  "default-src 'self'", "script-src 'self'", "style-src 'self' 'unsafe-inline'", "img-src 'self' data: blob:",
  "media-src 'self' blob:", "connect-src 'self'", "frame-ancestors 'none'", "base-uri 'self'", "form-action 'self'",
].join('; ');

/** Sent on every response, API and static alike (AUDIT-REFRESH §5). */
export const SECURITY_HEADERS: Record<string, string> = {
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'same-origin',
  'permissions-policy': 'microphone=(self)',
  'content-security-policy': CSP,
};

/** How many times an hour one address may open share links. */
export const SHARE_VIEWS_PER_HOUR = 60;

/** How long AI call logs and timeline events are kept, in days (AUDIT-REFRESH §2). */
const RETENTION_DAYS = 90;

/** Parses a JSON body; a malformed one is a 400, not a 500 (AUDIT 3.7). */
async function jsonBody<T>(c: Context): Promise<T> {
  try {
    const v = await c.req.json<T>();
    if (v && typeof v === 'object') return v;
  } catch { /* fall through */ }
  throw new DomainError('invalid', 'The request body is not valid JSON.');
}

const parseJson = (s: string): unknown => { try { return JSON.parse(s); } catch { return undefined; } };

/**
 * Accounts last seen over their speech allowance. For them /tts asks the
 * allowance first, so a refused account cannot keep spending at the provider.
 * Module level because a Worker builds the app anew for every request.
 */
const speechRefused = new Set<string>();

export function createApp(d: AppDeps) {
  const app = new Hono<Env>();
  const secure = (c: Context) => new URL(c.req.url).protocol === 'https:';
  const origin = (c: Context) => d.publicUrl ?? new URL(c.req.url).origin;

  app.onError((err, c) => {
    if (isDomainError(err)) {
      return c.json({ error: { code: err.code, message: err.message, details: err.details ?? null } }, (STATUS[err.code] ?? 400) as 400);
    }
    console.error(err);
    return c.json({ error: { code: 'internal', message: 'Something went wrong on our side. Please try again.' } }, 500);
  });

  app.use('*', async (c, next) => {
    await next();
    // A route may set its own value (a share link sends no referrer at all).
    for (const [k, v] of Object.entries(SECURITY_HEADERS)) if (!c.res.headers.has(k)) c.header(k, v);
  });

  async function startSession(c: Context, identity: Identity, opts: { grader?: boolean } = {}) {
    const account = await d.sim.signIn(identity, opts);
    const token = randomToken();
    const expires = new Date(Date.now() + SESSION_DAYS * 86_400_000);
    const now = Date.now();
    // Housekeeping rides on sign-in: expired sessions, stale claims, old rate windows, aged-out logs.
    await d.repo.purgeExpired(
      new Date(now).toISOString(),
      new Date(now - 2 * 86_400_000).toISOString(),
      new Date(now - RETENTION_DAYS * 86_400_000).toISOString(),
    );
    await d.repo.createSession(token, account.id, expires.toISOString());
    setCookie(c, SESSION, token, { httpOnly: true, secure: secure(c), sameSite: 'Lax', path: '/', expires });
    return account;
  }

  // ---- Grader sign-in -------------------------------------------------------
  // A stand-alone page (not the SPA) for the class's AI reviewer: one field for
  // the class key from CLASS_KEY, and a fixed ordinary account with no daily
  // limits that may type its answers. Never linked from the app.
  const GRADER: Identity = { subject: 'grader:ai-grader', email: 'ai-grader@grader.local', name: 'AI Grader' };
  const graderPage = (error: string | null, status: 200 | 401 | 403) => {
    const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>AI Grader sign-in</title>
<style>body{font-family:system-ui,sans-serif;margin:0;padding:24px;background:#f6f7f9;color:#111}main{max-width:420px;margin:12vh auto;background:#fff;border:1px solid #dde1e7;border-radius:12px;padding:24px}label{display:block;font-weight:600;margin-bottom:8px}input{width:100%;box-sizing:border-box;font-size:16px;padding:12px;border:1px solid #b8bec8;border-radius:8px}button{margin-top:16px;width:100%;font-size:16px;padding:12px;border:0;border-radius:8px;background:#1f5fbf;color:#fff;font-weight:600}p.err{color:#a11;margin:0 0 12px}p.muted{color:#555;font-size:14px}</style>
</head><body><main>
<h1>AI Grader sign-in</h1>
${error ? `<p class="err" role="alert">${error}</p>` : ''}
<form method="post" action="/grader">
<label for="key">Class key</label>
<input id="key" name="key" type="password" autocomplete="off" autocapitalize="off" spellcheck="false" required autofocus>
<button type="submit">Sign in</button>
</form>
<p class="muted">This signs you in as the fixed AI Grader account.</p>
</main></body></html>`;
    return new Response(html, { status, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' } });
  };
  const sameClassKey = async (guess: string): Promise<boolean> => {
    if (!d.classKey || !guess) return false;
    const enc = new TextEncoder();
    const [a, b] = await Promise.all([crypto.subtle.digest('SHA-256', enc.encode(guess.trim())), crypto.subtle.digest('SHA-256', enc.encode(d.classKey))]);
    const x = new Uint8Array(a), y = new Uint8Array(b);
    let diff = 0;
    for (let i = 0; i < x.length; i++) diff |= x[i]! ^ y[i]!;
    return diff === 0;
  };

  app.get('/grader', (c) => {
    c.header('cache-control', 'no-store');
    c.header('x-robots-tag', 'noindex');
    return graderPage(null, 200);
  });
  app.post('/grader', async (c) => {
    c.header('cache-control', 'no-store');
    c.header('x-robots-tag', 'noindex');
    const form = await c.req.formData().catch(() => null);
    const key = typeof form?.get('key') === 'string' ? String(form.get('key')) : '';
    if (!d.classKey) return graderPage('Sign-in is not available on this server.', 403);
    if (!(await sameClassKey(key))) return graderPage('That class key is not right.', 401);
    try {
      await startSession(c, GRADER, { grader: true });
      return c.redirect('/');
    } catch (e) {
      console.error('grader sign-in', e);
      return graderPage('Sign-in failed. Please try again.', 401);
    }
  });

  // ---- Auth ------------------------------------------------------------------

  app.get('/auth/google', (c) => {
    if (!d.google) return c.text('Google sign-in is not configured on this server.', 503);
    const state = randomToken(16);
    setCookie(c, STATE, state, { httpOnly: true, secure: secure(c), sameSite: 'Lax', path: '/auth', maxAge: 600 });
    return c.redirect(googleAuthUrl(d.google, `${origin(c)}/auth/google/callback`, state));
  });

  app.get('/auth/google/callback', async (c) => {
    const { code, state, error } = c.req.query();
    const expected = getCookie(c, STATE);
    deleteCookie(c, STATE, { path: '/auth' });
    if (error || !code || !state || state !== expected || !d.google) return c.redirect('/?signin=failed');
    try {
      await startSession(c, await googleIdentity(d.google, `${origin(c)}/auth/google/callback`, code));
      return c.redirect('/');
    } catch (e) {
      console.error('google sign-in', e);
      return c.redirect('/?signin=failed');
    }
  });

  app.post('/auth/dev', async (c) => {
    if (!d.devAuth) return c.json({ error: { code: 'forbidden', message: 'Dev sign-in is off.' } }, 403);
    const { email, name } = await jsonBody<{ email?: string; name?: string }>(c);
    if (!email || !/^[^@\s]+@[^@\s]+$/.test(email)) return c.json({ error: { code: 'invalid', message: 'Enter an email.' } }, 400);
    const account = await startSession(c, { subject: `dev:${email.toLowerCase()}`, email: email.toLowerCase(), name: name || email.split('@')[0]! });
    return c.json({ account });
  });

  app.get('/auth/config', (c) => c.json({ google: !!d.google, dev: d.devAuth }));

  app.post('/auth/logout', async (c) => {
    const token = getCookie(c, SESSION);
    if (token) await d.repo.deleteSession(token);
    deleteCookie(c, SESSION, { path: '/' });
    return c.json({ ok: true });
  });

  // ---- API guard ----------------------------------------------------------

  const api = new Hono<Env>();
  // CSRF: browsers cannot add a custom header cross-site without CORS, and we allow none.
  api.use('*', async (c, next) => {
    if (c.req.method !== 'GET' && c.req.header('x-requested-with') !== 'isim') {
      return c.json({ error: { code: 'forbidden', message: 'Missing request header.' } }, 403);
    }
    const token = getCookie(c, SESSION);
    const session = token ? await d.repo.getSession(token) : null;
    const account = session && Date.parse(session.expiresAt) > Date.now() ? await d.repo.getAccount(session.accountId) : null;
    if (!account) return c.json({ error: { code: 'unauthenticated', message: 'Please sign in.' } }, 401);
    const dev = d.devPassword ? await d.repo.getDevSettings(token!) : null;
    c.set('account', { ...account, dev, admin: d.sim.isAdminEmail(account.email) });
    c.set('token', token!);
    await next();
  });

  const me = (c: Context<Env>) => c.get('account');

  // ---- Dev mode ---------------------------------------------------------------
  // The password is a server secret (DEV_PASSWORD), compared by hash so timing
  // says nothing. Every guess is counted before it is compared, in one atomic
  // write per guess, so a parallel burst cannot outrun the limit (AUDIT 1.5).

  const sha = async (s: string) => new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)));
  async function isDevPassword(guess: string): Promise<boolean> {
    if (!d.devPassword || !guess) return false;
    const [a, b] = await Promise.all([sha(guess.trim()), sha(d.devPassword)]);
    let diff = 0;
    for (let i = 0; i < a.length; i++) diff |= a[i]! ^ b[i]!;
    return diff === 0;
  }
  /** Unlocks dev mode for this session when `guess` is the password and the account has guesses left today. */
  async function tryUnlock(c: Context<Env>, guess: string): Promise<DevSettings | null> {
    if (!d.devPassword || !guess.trim()) return null;
    const key = `dev:${me(c).id}`;
    const day = new Date().toISOString().slice(0, 10);
    if (!(await d.repo.hit(key, DEV_GUESSES_PER_DAY, `${day}T00:00:00.000Z`))) return null;
    if (!(await isDevPassword(guess))) return null;
    await d.repo.resetHits(key);
    const token = c.get('token');
    const settings = (await d.repo.getDevSettings(token)) ?? DEV_DEFAULTS;
    await d.repo.setDevSettings(token, settings);
    return settings;
  }
  const requireDev = (c: Context<Env>) => {
    if (!me(c).dev) return c.json({ error: { code: 'forbidden', message: 'Dev mode is not on for this session.' } }, 403);
    return null;
  };
  const answerLimit = (a: Account) => {
    const max = a.dev?.maxAnswerSec ? a.dev.maxAnswerSec * 1000 : d.sim.config.maxAnswerMs;
    return { maxAnswerMs: max, warnAtMs: max - Math.min(30_000, max / 2) };
  };

  api.post('/dev/unlock', async (c) => {
    const { password } = await c.req.json<{ password?: string }>().catch(() => ({ password: '' }));
    const dev = await tryUnlock(c, String(password ?? ''));
    return dev ? c.json({ dev }) : c.json({ error: { code: 'forbidden', message: 'Not unlocked.' } }, 403);
  });
  api.get('/dev', async (c) => {
    const denied = requireDev(c);
    if (denied) return denied;
    const a = me(c);
    const { dev, ...account } = a;
    return c.json({
      settings: dev, account, cap: await d.sim.capStatus(a), limits: answerLimit(a),
      server: {
        strategies: d.info ?? {}, simulator: d.sim.config, serverTts: !!d.tts, sttKeepsFillers: d.sttKeepsFillers,
        googleSignIn: !!d.google, devSignIn: d.devAuth, publicUrl: d.publicUrl ?? null, envKeys: d.envKeys ?? [],
      },
      counts: {
        accounts: (await d.repo.listAccounts()).length,
        interviews: await d.repo.countInterviews({ includeDeleted: true }),
        mine: await d.repo.countInterviews({ ownerId: a.id, includeDeleted: true }),
      },
    });
  });
  api.put('/dev', async (c) => {
    const denied = requireDev(c);
    if (denied) return denied;
    const b = await c.req.json<Partial<DevSettings>>().catch(() => ({} as Partial<DevSettings>));
    const cur = me(c).dev!;
    const int = (v: unknown, lo: number, hi: number, fallback: number | null) =>
      v === null ? null : typeof v === 'number' && Number.isInteger(v) && v >= lo && v <= hi ? v : fallback;
    const next: DevSettings = {
      viewAs: b.viewAs === 'user' || b.viewAs === 'staff' ? b.viewAs : cur.viewAs,
      noCap: typeof b.noCap === 'boolean' ? b.noCap : cur.noCap,
      maxAnswerSec: 'maxAnswerSec' in b ? int(b.maxAnswerSec, 5, 600, cur.maxAnswerSec) : cur.maxAnswerSec,
      mainQuestions: 'mainQuestions' in b ? int(b.mainQuestions, 1, 10, cur.mainQuestions) : cur.mainQuestions,
      skipMicCheck: typeof b.skipMicCheck === 'boolean' ? b.skipMicCheck : cur.skipMicCheck,
      fail: b.fail && ['none', 'interviewer', 'transcription', 'report'].includes(b.fail) ? b.fail : cur.fail,
    };
    await d.repo.setDevSettings(c.get('token'), next);
    return c.json({ settings: next });
  });
  api.post('/dev/reset-notice', async (c) => {
    const denied = requireDev(c);
    if (denied) return denied;
    const { dev: _dev, ...account } = me(c);
    await d.repo.upsertAccount({ ...account, noticeAcceptedAt: null });
    return c.json({ ok: true });
  });
  api.post('/dev/exit', async (c) => {
    const denied = requireDev(c);
    if (denied) return denied;
    await d.repo.setDevSettings(c.get('token'), null);
    return c.json({ ok: true });
  });

  api.get('/me', async (c) => {
    const account = me(c);
    return c.json({
      account, cap: await d.sim.capStatus(account),
      config: {
        serverTts: !!d.tts, sttKeepsFillers: d.sttKeepsFillers, ...answerLimit(account), ...d.info,
      },
    });
  });
  api.post('/notice', async (c) => c.json({ account: await d.sim.acceptNotice(me(c)) }));
  // Self-serve erasure (idea 26): irreversible, so it needs an explicit confirmation word.
  api.post('/me/erase', async (c) => {
    const body = await jsonBody<{ confirm?: string }>(c);
    if (String(body.confirm ?? '').trim().toLowerCase() !== 'erase') throw new DomainError('invalid', 'Type erase to confirm.');
    const token = c.get('token');
    await d.sim.erase(me(c));
    await d.repo.deleteSession(token);
    deleteCookie(c, SESSION, { path: '/' });
    return c.json({ ok: true });
  });

  api.post('/interviews', async (c) => {
    const body = await c.req.json<StartOptions>().catch((): StartOptions => ({}));
    const role = String(body.targetRole ?? '');
    // Every role typed while dev mode exists is a guess, counted before comparing.
    const dev = await tryUnlock(c, role);
    if (dev) return c.json({ dev });
    const r = await d.sim.start(me(c), body);
    return c.json({ ...r, cap: await d.sim.capStatus(me(c)) }, 201);
  });
  api.get('/interviews', async (c) => c.json({ interviews: await d.sim.history(me(c)) }));
  api.get('/history/summary', async (c) => c.json(await d.sim.historySummary(me(c))));
  api.get('/history/topfix', async (c) => c.json({ topFix: await d.sim.topFix(me(c)) }));
  api.get('/interviews/:id', async (c) => c.json(await d.sim.view(me(c), c.req.param('id'))));
  // The attempts at the question a drill repeats; null when it is not a drill or its source is gone.
  api.get('/interviews/:id/drill', async (c) => c.json({ comparison: await d.sim.drillComparison(me(c), c.req.param('id')) }));
  api.delete('/interviews/:id', async (c) => { await d.sim.delete(me(c), c.req.param('id')); return c.json({ ok: true }); });
  api.delete('/interviews/:id/permanently', async (c) => { await d.sim.deletePermanently(me(c), c.req.param('id')); return c.json({ ok: true }); });
  api.post('/interviews/:id/restore', async (c) => { await d.sim.restore(me(c), c.req.param('id')); return c.json({ ok: true }); });

  api.post('/interviews/:id/answer', async (c) => {
    const form = await c.req.formData().catch(() => { throw new DomainError('invalid', 'The request body is not a form.'); });
    const file = form.get('audio');
    const text = form.get('text');
    const audio = file && typeof file !== 'string'
      ? { bytes: new Uint8Array(await file.arrayBuffer()), mime: file.type || 'audio/webm' }
      : undefined;
    if (audio && audio.bytes.length > 20 * 1024 * 1024) return c.json({ error: { code: 'invalid', message: 'Recording too large.' } }, 413);
    // Typed answers are for the AI Grader account only; any other account must record.
    if (!audio && typeof text === 'string' && text.trim() && !isGrader(me(c))) {
      throw new DomainError('forbidden', 'Typed answers are only allowed for the AI Grader account.');
    }
    const recordingMs = Number(form.get('recordingMs'));
    const pitch = form.get('pitch');
    const lostAudio = form.get('lostAudio');
    const r = await d.sim.answer(me(c), c.req.param('id'), {
      turnId: String(form.get('turnId') ?? ''), audio, text: typeof text === 'string' ? text : undefined,
      recordingMs: Number.isFinite(recordingMs) && recordingMs > 0 ? recordingMs : null,
      timedOut: form.get('timedOut') === 'true',
      hints: form.get('hints') !== 'false',
      ending: form.get('ending') === 'true',
      pitch: typeof pitch === 'string' && pitch ? parseJson(pitch) : undefined,
      lostAudio: typeof lostAudio === 'string' && lostAudio ? parseJson(lostAudio) : undefined,
    });
    return c.json(r);
  });
  api.post('/interviews/:id/end', async (c) => c.json({ interview: await d.sim.end(me(c), c.req.param('id')) }));
  api.post('/interviews/:id/events', async (c) => {
    const body = await jsonBody<{ type: string; turnId?: string; data?: Record<string, unknown> }>(c);
    await d.sim.event(me(c), c.req.param('id'), body);
    return c.json({ ok: true });
  });
  api.post('/interviews/:id/report', async (c) => {
    const body = await c.req.json<{ force?: boolean }>().catch(() => ({ force: false }));
    return c.json({ report: await d.sim.report(me(c), c.req.param('id'), { force: !!body.force }) });
  });
  // Streamed report (idea 24): phases now, model tokens as they arrive, then the report.
  api.post('/interviews/:id/report/stream', async (c) => {
    const account = me(c);
    const id = c.req.param('id');
    const body = await c.req.json<{ force?: boolean }>().catch(() => ({ force: false }));
    const enc = new TextEncoder();
    const frame = (event: string, data: unknown) => enc.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    const stream = new ReadableStream<Uint8Array>({
      async start(controller) {
        const send = (event: string, data: unknown) => { try { controller.enqueue(frame(event, data)); } catch { /* client left */ } };
        try {
          send('phase', { phase: 'reading' });
          send('phase', { phase: 'analyzing' });
          const report = await d.sim.report(account, id, { force: !!body.force }, (t) => send('token', { t }));
          send('phase', { phase: 'saving' });
          send('report', report);
        } catch (e) {
          send('error', { code: isDomainError(e) ? e.code : 'internal', message: isDomainError(e) ? e.message : 'The report could not be produced.' });
        } finally {
          try { controller.close(); } catch { /* already closed */ }
        }
      },
    });
    return new Response(stream, { headers: { 'content-type': 'text/event-stream', 'cache-control': 'no-store', 'x-accel-buffering': 'no' } });
  });
  // The report so far (practice mode only): the same phases and tokens as the report
  // stream, and nothing written down — the interview is still going (see Simulator.checkpoint).
  api.post('/interviews/:id/checkpoint/stream', async (c) => {
    const account = me(c);
    const id = c.req.param('id');
    const enc = new TextEncoder();
    const frame = (event: string, data: unknown) => enc.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    const stream = new ReadableStream<Uint8Array>({
      async start(controller) {
        const send = (event: string, data: unknown) => { try { controller.enqueue(frame(event, data)); } catch { /* client left */ } };
        try {
          send('phase', { phase: 'reading' });
          send('phase', { phase: 'analyzing' });
          send('checkpoint', await d.sim.checkpoint(account, id, (t) => send('token', { t })));
        } catch (e) {
          send('error', { code: isDomainError(e) ? e.code : 'internal', message: isDomainError(e) ? e.message : 'The check-in could not be written.' });
        } finally {
          try { controller.close(); } catch { /* already closed */ }
        }
      },
    });
    return new Response(stream, { headers: { 'content-type': 'text/event-stream', 'cache-control': 'no-store', 'x-accel-buffering': 'no' } });
  });
  api.post('/interviews/:id/rating', async (c) => {
    const body = await jsonBody<{ score: number; comment?: string }>(c);
    return c.json({ grade: await d.sim.rate(me(c), c.req.param('id'), body) });
  });
  // Talking back to the feedback (§4.2, §4.14): the owner scores themselves, and
  // may object to a fix or a note. Both are the owner's alone; staff have /team.
  api.post('/interviews/:id/self-rating', async (c) => {
    const body = await jsonBody<{ turnId?: unknown; score?: unknown }>(c);
    return c.json({ grade: await d.sim.selfRate(me(c), c.req.param('id'), body) });
  });
  api.post('/interviews/:id/talk-back', async (c) => {
    const body = await jsonBody<{ target?: unknown; kind?: unknown; comment?: unknown }>(c);
    return c.json(await d.sim.talkBack(me(c), c.req.param('id'), body));
  });
  // What the browser works out from a recording — its pitch track and where the
  // microphone lost sound — sent after the answer itself so it adds no wait.
  api.post('/interviews/:id/turns/:turnId/pitch', async (c) => {
    const body = await jsonBody<{ pitch?: unknown; lostAudio?: unknown }>(c);
    await d.sim.addAnswerNumbers(me(c), c.req.param('id'), c.req.param('turnId'), body);
    return c.json({ ok: true });
  });
  api.get('/interviews/:id/turns/:turnId/audio', async (c) => {
    const a = await d.sim.audio(me(c), c.req.param('id'), c.req.param('turnId'));
    return new Response(a.bytes as BodyInit, { headers: { 'content-type': a.mime, 'cache-control': 'private, max-age=3600' } });
  });
  api.post('/tts', async (c) => {
    if (!d.tts) return c.json({ error: { code: 'invalid', message: 'Server speech is off; the browser speaks.' } }, 400);
    const { text } = await jsonBody<{ text: string }>(c);
    await d.sim.allowSpeech(me(c));
    const a = await d.tts.synthesize(String(text).slice(0, 1000));
    return new Response(a.bytes as BodyInit, { headers: { 'content-type': a.mime } });
  });
  // The same, streamed, for an <audio src>: playback starts with the first bytes instead of
  // after the whole file. A GET is safe here: the Lax session cookie is not sent on
  // another site's <audio>, so no other page can spend this account's allowance.
  api.get('/tts', async (c) => {
    if (!d.tts) return c.json({ error: { code: 'invalid', message: 'Server speech is off; the browser speaks.' } }, 400);
    const tts = d.tts;
    const text = (c.req.query('text') ?? '').slice(0, 1000);
    if (!text.trim()) return c.json({ error: { code: 'invalid', message: 'No text to speak.' } }, 400);
    const speak = async (): Promise<SpeechAudio | SpeechStream> => (tts.stream ? tts.stream(text) : tts.synthesize(text));
    const speechResponse = (s: SpeechAudio | SpeechStream) => new Response(('body' in s ? s.body : s.bytes) as BodyInit, {
      headers: { 'content-type': s.mime, 'cache-control': 'private, no-store' },
    });
    // The daily allowance is a database write; asking the provider for the first
    // bytes is network. Nothing needs one before the other, so both start now:
    // the write used to sit in the silence between "thinking" and the first word.
    const account = me(c);
    if (speechRefused.has(account.id)) {
      await d.sim.allowSpeech(account);
      speechRefused.delete(account.id);
      return speechResponse(await speak());
    }
    const speech = speak();
    // It may fail while the allowance is still being written; `await speech` below reports it.
    speech.catch(() => {});
    try {
      await d.sim.allowSpeech(account);
    } catch (e) {
      if (isDomainError(e)) speechRefused.add(account.id);
      // Over the allowance: drop the clip that was already being made.
      speech.then((s) => ('body' in s ? s.body.cancel().catch(() => {}) : undefined)).catch(() => {});
      throw e;
    }
    return speechResponse(await speech);
  });

  // ---- Job posting ----------------------------------------------------------------

  // Reads a pasted posting into competencies, before the interview starts. The
  // posting is not stored: only what was read out of it, with the interview
  // it shaped (returned to the client and sent back when starting).
  api.post('/job-posting', async (c) => {
    const body = await jsonBody<{ posting?: unknown }>(c);
    return c.json(await d.sim.extractCompetencies(me(c), body.posting));
  });

  // ---- Team -------------------------------------------------------------------

  api.get('/team/interviews', async (c) => c.json({ rows: await d.sim.teamList(me(c)) }));
  // Read-only: what people said about their own reports (talk-back).
  api.get('/team/user-feedback', async (c) => c.json({ grades: await d.sim.userFeedback(me(c)) }));
  api.get('/team/summary', async (c) => c.json(await d.sim.teamSummary(me(c))));
  api.get('/team/export', async (c) => {
    const lines = d.sim.exportLines(me(c)); // throws forbidden before streaming starts
    const enc = new TextEncoder();
    const body = new ReadableStream<Uint8Array>({
      async pull(ctl) {
        const { value, done } = await lines.next();
        if (done) ctl.close();
        else ctl.enqueue(enc.encode(value));
      },
      async cancel() { await lines.return(undefined); },
    });
    return new Response(body, {
      headers: { 'content-type': 'application/x-ndjson', 'content-disposition': `attachment; filename="interviews-${new Date().toISOString().slice(0, 10)}.jsonl"` },
    });
  });
  api.get('/team/interviews/:id/trace', async (c) => c.json(await d.sim.trace(me(c), c.req.param('id'))));
  api.post('/team/interviews/:id/grades', async (c) => {
    const body = await jsonBody<{ target: GradeTarget; metric: string; score?: number; label?: string; comment?: string }>(c);
    return c.json({ grade: await d.sim.grade(me(c), c.req.param('id'), body) });
  });

  // ---- Evals (admins only; the Evals service checks) ---------------------------

  api.get('/eval', async (c) => {
    const limit = Number(c.req.query('limit')) || undefined;
    const offset = Number(c.req.query('offset')) || undefined;
    return c.json(await d.sim.evals.board(me(c), { limit, offset }));
  });
  api.post('/eval/interviews/:id/rerun', async (c) => {
    const body = await jsonBody<{ kinds?: unknown }>(c);
    const kinds = Array.isArray(body.kinds) ? body.kinds.filter((k): k is RerunKind => k === 'transcript' || k === 'audio') : [];
    if (!kinds.length) throw new DomainError('invalid', 'Pick transcript, audio or both.');
    return c.json({ runs: await d.sim.evals.rerun(me(c), c.req.param('id'), [...new Set(kinds)]) });
  });
  api.post('/eval/runs/:id/judge', async (c) => c.json({ run: await d.sim.evals.judge(me(c), c.req.param('id')) }));
  api.put('/eval/runs/:id', async (c) => {
    const body = await jsonBody<{ notes?: unknown; review?: unknown }>(c);
    return c.json({ run: await d.sim.evals.update(me(c), c.req.param('id'), body) });
  });

  // ---- Report links ------------------------------------------------------

  api.post('/interviews/:id/shares', async (c) => {
    const { days, parts } = await jsonBody<{ days?: number; parts?: unknown }>(c);
    return c.json(await d.sim.sharing.createShare(me(c), c.req.param('id'), days, parts), 201);
  });
  api.get('/interviews/:id/shares', async (c) => c.json({ shares: await d.sim.sharing.listShares(me(c), c.req.param('id')) }));
  api.delete('/shares/:id', async (c) => { await d.sim.sharing.revokeShare(me(c), c.req.param('id')); return c.json({ ok: true }); });

  // The only data anyone can read without signing in: a shared report and the
  // sample. Registered on the app before the API guard, so no session is asked
  // for. The page itself is the ordinary app (the worker serves it for /share/*
  // and /sample-report); it fetches these.
  const publicHeaders = (c: Context) => {
    c.header('cache-control', 'no-store');
    c.header('x-robots-tag', 'noindex');
    c.header('referrer-policy', 'no-referrer');
  };
  const audioResponse = (a: { bytes: Uint8Array; mime: string }) => new Response(a.bytes as BodyInit, {
    headers: { 'content-type': a.mime, 'cache-control': 'private, no-store', 'x-robots-tag': 'noindex', 'referrer-policy': 'no-referrer' },
  });
  app.get('/api/share/:token', async (c) => {
    publicHeaders(c);
    const ip = c.req.header('cf-connecting-ip') ?? 'unknown';
    const hour = new Date();
    hour.setUTCMinutes(0, 0, 0);
    if (!(await d.repo.hit(`share:${ip}`, SHARE_VIEWS_PER_HOUR, hour.toISOString()))) {
      return c.json({ error: { code: 'rate_limited', message: 'Too many tries from your network. Please try again in an hour.' } }, 429);
    }
    return c.json({ view: await d.sim.sharing.sharedView(c.req.param('token')), keepsFillers: d.sttKeepsFillers });
  });
  // Audio is not counted: one page plays many answers, and each still needs a live link that shares recordings.
  app.get('/api/share/:token/turns/:turnId/audio', async (c) =>
    audioResponse(await d.sim.sharing.sharedAudio(c.req.param('token'), c.req.param('turnId'))));

  const noSample = (c: Context) => c.json({ error: { code: 'not_found', message: 'There is no sample report right now.' } }, 404);
  app.get('/api/sample', async (c) => {
    publicHeaders(c);
    if (!d.sampleInterviewId) return noSample(c);
    return c.json({ view: await d.sim.sharing.sampleView(d.sampleInterviewId), keepsFillers: d.sttKeepsFillers });
  });
  app.get('/api/sample/turns/:turnId/audio', async (c) => {
    if (!d.sampleInterviewId) return noSample(c);
    return audioResponse(await d.sim.sharing.sampleAudio(d.sampleInterviewId, c.req.param('turnId')));
  });

  app.route('/api', api);
  app.get('/healthz', (c) => c.json({ ok: true }));
  return app;
}
