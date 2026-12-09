import { describe, expect, it } from 'vitest';
import { createNodeSimulator } from '@isim/adapters/node';
import { createApp } from '../src/app.ts';
import { configFromEnv } from '../src/config.ts';

function makeApp() {
  const env = { LLM_PROVIDER: 'mock', STT_PROVIDER: 'mock', AUTH_DEV: '1', TEAM_EMAILS: 'ta@example.edu' };
  const { sim, repo, strategies } = createNodeSimulator({ env });
  return createApp({ sim, repo, ...configFromEnv(env, strategies) });
}

/** A tiny browser: keeps the session cookie and sends the CSRF header. */
function client(app: ReturnType<typeof makeApp>) {
  let cookie = '';
  const call = async (method: string, path: string, body?: unknown, form?: FormData) => {
    const headers: Record<string, string> = { 'x-requested-with': 'isim' };
    if (cookie) headers.cookie = cookie;
    if (body !== undefined) headers['content-type'] = 'application/json';
    const res = await app.request(path, { method, headers, body: form ?? (body !== undefined ? JSON.stringify(body) : undefined) });
    const set = res.headers.get('set-cookie');
    if (set?.startsWith('isim_session=')) cookie = set.split(';')[0]!;
    const type = res.headers.get('content-type') ?? '';
    return { status: res.status, body: type.startsWith('application/json') ? await res.json() as any : await res.text() };
  };
  return { call, signIn: (email: string) => call('POST', '/auth/dev', { email }) };
}

describe('HTTP API', () => {
  it('requires sign-in and the CSRF header', async () => {
    const app = makeApp();
    expect((await app.request('/api/me')).status).toBe(401);
    const c = client(app);
    await c.signIn('s@example.edu');
    expect((await c.call('GET', '/api/me')).status).toBe(200);
    const noHeader = await app.request('/api/notice', { method: 'POST' });
    expect(noHeader.status).toBe(403);
  });

  it('runs an interview over HTTP and returns a report', async () => {
    const c = client(makeApp());
    await c.signIn('s@example.edu');
    expect((await c.call('POST', '/api/interviews', {})).body.error.code).toBe('notice_required');
    await c.call('POST', '/api/notice');
    const started = await c.call('POST', '/api/interviews', { targetRole: 'Data analyst', length: 'short' });
    expect(started.status).toBe(201);
    expect(started.body.cap.remaining).toBe(2);
    const id = started.body.interview.id;
    let turn = started.body.turn;
    while (turn) {
      const f = new FormData();
      f.set('turnId', turn.id);
      f.set('recordingMs', '45000');
      f.set('audio', new Blob(['Um, I led the move to a new database and, like, cut costs by 30 percent.'], { type: 'text/plain' }), 'a.txt');
      const r = await c.call('POST', `/api/interviews/${id}/answer`, undefined, f);
      expect(r.status).toBe(200);
      turn = r.body.next;
    }
    const rep = await c.call('POST', `/api/interviews/${id}/report`, {});
    expect(rep.body.report.fixes).toHaveLength(3);
    expect((await c.call('POST', `/api/interviews/${id}/rating`, { score: 4 })).status).toBe(200);
    const view = await c.call('GET', `/api/interviews/${id}`);
    expect(view.body.rating.score).toBe(4);
    const audio = await c.call('GET', `/api/interviews/${id}/turns/${view.body.turns[0].id}/audio`);
    expect(audio.status).toBe(200);
  });

  it('maps errors: 404 for others, 403 team for students, 429 over the cap', async () => {
    const app = makeApp();
    const a = client(app), b = client(app), ta = client(app);
    await a.signIn('a@example.edu'); await b.signIn('b@example.edu'); await ta.signIn('ta@example.edu');
    await a.call('POST', '/api/notice');
    const { body } = await a.call('POST', '/api/interviews', {});
    expect((await b.call('GET', `/api/interviews/${body.interview.id}`)).status).toBe(404);
    expect((await a.call('GET', '/api/team/interviews')).status).toBe(403);
    expect((await ta.call('GET', '/api/team/interviews')).body.rows).toHaveLength(1);
    await a.call('POST', '/api/interviews', {}); await a.call('POST', '/api/interviews', {});
    const over = await a.call('POST', '/api/interviews', {});
    expect(over.status).toBe(429);
    expect(over.body.error.details.resetsAt).toBeTruthy();
    const exp = await ta.call('GET', '/api/team/export');
    expect(String(exp.body).trim().split('\n')).toHaveLength(3);
  });
});
