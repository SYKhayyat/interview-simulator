// HTTP controllers. Each route: authenticate, parse, call one Simulator
// method, return JSON. Domain errors map to status codes in one place.
import { Hono, type Context } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import {
  type Account, type GradeTarget, type InterviewLength, type Repository, type Simulator, type TtsStrategy, isDomainError,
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
}

type Env = { Variables: { account: Account } };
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
    c.set('account', account);
    await next();
  });

  const me = (c: Context<Env>) => c.get('account');

  api.get('/me', async (c) => {
    const account = me(c);
    return c.json({
      account, cap: await d.sim.capStatus(account),
      config: {
        serverTts: !!d.tts, sttKeepsFillers: d.sttKeepsFillers, maxAnswerMs: d.sim.config.maxAnswerMs,
        warnAtMs: d.sim.config.maxAnswerMs - 30_000, ...d.info,
      },
    });
  });
  api.post('/notice', async (c) => c.json({ account: await d.sim.acceptNotice(me(c)) }));

  api.post('/interviews', async (c) => {
    const body = await c.req.json<{ targetRole?: string; length?: InterviewLength }>().catch(() => ({} as { targetRole?: string; length?: InterviewLength }));
    const r = await d.sim.start(me(c), body);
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
