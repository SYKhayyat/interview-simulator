// HTTP controllers. Each route: authenticate, parse, call one Simulator
// method, return JSON. Domain errors map to status codes in one place.
import { Hono, type Context } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import {
  type Account, DEV_DEFAULTS, type DevSettings, type GradeTarget, type InterviewLength, type Repository, type Simulator, type TtsStrategy, isDomainError,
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
}

type Env = { Variables: { account: Account; token: string } };
/** Wrong dev password guesses a session gets before unlocking stops working for it. */
const DEV_MAX_FAILURES = 10;
const SESSION = 'isim_session';
const STATE = 'isim_oauth_state';
const SESSION_DAYS = 30;

const STATUS: Record<string, number> = {
  unauthenticated: 401, forbidden: 403, not_found: 404, notice_required: 403, daily_cap: 429,
  empty_transcript: 422, ai_unavailable: 503, invalid: 400, conflict: 409,
};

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
    c.header('x-content-type-options', 'nosniff');
    c.header('referrer-policy', 'same-origin');
    c.header('permissions-policy', 'microphone=(self)');
  });

  async function startSession(c: Context, identity: Identity) {
    const account = await d.sim.signIn(identity);
    const token = randomToken();
    const expires = new Date(Date.now() + SESSION_DAYS * 86_400_000);
    await d.repo.createSession(token, account.id, expires.toISOString());
    setCookie(c, SESSION, token, { httpOnly: true, secure: secure(c), sameSite: 'Lax', path: '/', expires });
    return account;
  }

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
    const { email, name } = await c.req.json<{ email?: string; name?: string }>();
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
    const dev = d.devPassword ? (await d.repo.getDevSession(token!)).settings : null;
    c.set('account', { ...account, dev });
    c.set('token', token!);
    await next();
  });

  const me = (c: Context<Env>) => c.get('account');

  // ---- Dev mode ---------------------------------------------------------------
  // The password is a server secret (DEV_PASSWORD), compared by hash so timing
  // says nothing. A session gets DEV_MAX_FAILURES wrong guesses; guesses made by
  // starting a real interview are not counted, since each one uses up the cap.

  const sha = async (s: string) => new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)));
  async function isDevPassword(guess: string): Promise<boolean> {
    if (!d.devPassword || !guess) return false;
    const [a, b] = await Promise.all([sha(guess.trim()), sha(d.devPassword)]);
    let diff = 0;
    for (let i = 0; i < a.length; i++) diff |= a[i]! ^ b[i]!;
    return diff === 0;
  }
  /** Unlocks dev mode for this session when `guess` is the password; `count` records a miss. */
  async function tryUnlock(c: Context<Env>, guess: string, count: boolean): Promise<DevSettings | null> {
    if (!d.devPassword) return null;
    const token = c.get('token');
    const state = await d.repo.getDevSession(token);
    if (state.failures >= DEV_MAX_FAILURES) return null;
    if (await isDevPassword(guess)) {
      const settings = state.settings ?? DEV_DEFAULTS;
      await d.repo.setDevSettings(token, settings);
      return settings;
    }
    if (count) await d.repo.addDevFailure(token);
    return null;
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
    const dev = await tryUnlock(c, String(password ?? ''), true);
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
        interviews: (await d.repo.listInterviews({ includeDeleted: true })).length,
        mine: (await d.repo.listInterviews({ ownerId: a.id, includeDeleted: true })).length,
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

  api.post('/interviews', async (c) => {
    const body = await c.req.json<{ targetRole?: string; length?: InterviewLength }>().catch(() => ({} as { targetRole?: string; length?: InterviewLength }));
    const role = String(body.targetRole ?? '');
    if (await isDevPassword(role)) {
      const dev = await tryUnlock(c, role, false);
      if (dev) return c.json({ dev });
    }
    let r;
    try {
      r = await d.sim.start(me(c), body);
    } catch (e) {
      // At the cap a wrong guess costs nothing, so it counts toward the lockout.
      if (d.devPassword && role.trim() && isDomainError(e) && e.code === 'daily_cap') await d.repo.addDevFailure(c.get('token'));
      throw e;
    }
    return c.json({ ...r, cap: await d.sim.capStatus(me(c)) }, 201);
  });
  api.get('/interviews', async (c) => c.json({ interviews: await d.sim.history(me(c)) }));
  api.get('/interviews/:id', async (c) => c.json(await d.sim.view(me(c), c.req.param('id'))));
  api.delete('/interviews/:id', async (c) => { await d.sim.delete(me(c), c.req.param('id')); return c.json({ ok: true }); });

  api.post('/interviews/:id/answer', async (c) => {
    const form = await c.req.formData();
    const file = form.get('audio');
    const text = form.get('text');
    const audio = file && typeof file !== 'string'
      ? { bytes: new Uint8Array(await file.arrayBuffer()), mime: file.type || 'audio/webm' }
      : undefined;
    if (audio && audio.bytes.length > 20 * 1024 * 1024) return c.json({ error: { code: 'invalid', message: 'Recording too large.' } }, 413);
    const recordingMs = Number(form.get('recordingMs'));
    const r = await d.sim.answer(me(c), c.req.param('id'), {
      turnId: String(form.get('turnId') ?? ''), audio, text: typeof text === 'string' ? text : undefined,
      recordingMs: Number.isFinite(recordingMs) && recordingMs > 0 ? recordingMs : null,
      timedOut: form.get('timedOut') === 'true',
    });
    return c.json(r);
  });
  api.post('/interviews/:id/end', async (c) => c.json({ interview: await d.sim.end(me(c), c.req.param('id')) }));
  api.post('/interviews/:id/events', async (c) => {
    const body = await c.req.json<{ type: string; turnId?: string; data?: Record<string, unknown> }>();
    await d.sim.event(me(c), c.req.param('id'), body);
    return c.json({ ok: true });
  });
  api.post('/interviews/:id/report', async (c) => {
    const body = await c.req.json<{ force?: boolean }>().catch(() => ({ force: false }));
    return c.json({ report: await d.sim.report(me(c), c.req.param('id'), { force: !!body.force }) });
  });
  api.post('/interviews/:id/rating', async (c) => {
    const body = await c.req.json<{ score: number; comment?: string }>();
    return c.json({ grade: await d.sim.rate(me(c), c.req.param('id'), body) });
  });
  api.get('/interviews/:id/turns/:turnId/audio', async (c) => {
    const a = await d.sim.audio(me(c), c.req.param('id'), c.req.param('turnId'));
    return new Response(a.bytes as BodyInit, { headers: { 'content-type': a.mime, 'cache-control': 'private, max-age=3600' } });
  });
  api.post('/tts', async (c) => {
    if (!d.tts) return c.json({ error: { code: 'invalid', message: 'Server speech is off; the browser speaks.' } }, 400);
    const { text } = await c.req.json<{ text: string }>();
    const a = await d.tts.synthesize(String(text).slice(0, 1000));
    return new Response(a.bytes as BodyInit, { headers: { 'content-type': a.mime } });
  });

  // ---- Team -------------------------------------------------------------------

  api.get('/team/interviews', async (c) => c.json({ rows: await d.sim.teamList(me(c)) }));
  api.get('/team/summary', async (c) => c.json(await d.sim.teamSummary(me(c))));
  api.get('/team/export', async (c) => {
    const body = await d.sim.exportJsonl(me(c));
    return new Response(body, {
      headers: { 'content-type': 'application/x-ndjson', 'content-disposition': `attachment; filename="interviews-${new Date().toISOString().slice(0, 10)}.jsonl"` },
    });
  });
  api.get('/team/interviews/:id/trace', async (c) => c.json(await d.sim.trace(me(c), c.req.param('id'))));
  api.post('/team/interviews/:id/grades', async (c) => {
    const body = await c.req.json<{ target: GradeTarget; metric: string; score?: number; label?: string; comment?: string }>();
    return c.json({ grade: await d.sim.grade(me(c), c.req.param('id'), body) });
  });

  app.route('/api', api);
  app.get('/healthz', (c) => c.json({ ok: true }));
  return app;
}
