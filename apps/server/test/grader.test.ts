import { describe, expect, it } from 'vitest';
import { createNodeSimulator } from '@isim/adapters/node';
import { createApp } from '../src/app.ts';
import { configFromEnv } from '../src/config.ts';

const KEY = 'test-class-key';

function makeApp(extra: Record<string, string> = {}) {
  const env = { LLM_PROVIDER: 'mock', STT_PROVIDER: 'mock', AUTH_DEV: '1', ...extra };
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
    return { status: res.status, body: type.startsWith('application/json') ? await res.json() as any : await res.text(), headers: res.headers };
  };
  return { call, get cookie() { return cookie; } };
}

async function graderClient(app: ReturnType<typeof makeApp>) {
  const c = client(app);
  const form = new FormData();
  form.set('key', KEY);
  const res = await c.call('POST', '/grader', undefined, form);
  expect(res.status).toBe(302);
  expect(res.headers.get('location')).toBe('/');
  return c;
}

describe('/grader sign-in', () => {
  it('serves one key field and a sign-in button, and never the class key itself', async () => {
    const app = makeApp({ CLASS_KEY: KEY });
    const res = await app.request('/grader');
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('text/html');
    const html = await res.text();
    expect(html).toMatch(/<form method="post" action="\/grader">/);
    expect((html.match(/<input /g) ?? []).length).toBe(1);
    expect(html).toContain('>Sign in</button>');
    expect(html).toContain('name="viewport"');
    expect(html).not.toContain(KEY);
  });

  it('signs in the fixed AI Grader account with the right key only, and never without CLASS_KEY', async () => {
    const app = makeApp({ CLASS_KEY: KEY });
    const wrong = client(app);
    const bad = new FormData();
    bad.set('key', 'not-the-key');
    const refused = await wrong.call('POST', '/grader', undefined, bad);
    expect(refused.status).toBe(401);
    expect(String(refused.body)).toContain('not right');
    expect(wrong.cookie).toBe('');
    expect((await wrong.call('GET', '/api/me')).status).toBe(401);

    // Unset CLASS_KEY: even the right-looking key signs nobody in.
    const unset = client(makeApp());
    const noKey = new FormData();
    noKey.set('key', KEY);
    const none = await unset.call('POST', '/grader', undefined, noKey);
    expect(none.status).toBe(403);
    expect(unset.cookie).toBe('');

    const c = await graderClient(app);
    const me = await c.call('GET', '/api/me');
    expect(me.status).toBe(200);
    expect(me.body.account).toMatchObject({ name: 'AI Grader', role: 'user', grader: true });
    expect(me.body.account.admin).toBeFalsy();
    expect(me.body.account.dev ?? null).toBeNull();
    expect(me.body.cap.exempt).toBe(true);
    // Ordinary user rights: not staff, not an admin.
    expect((await c.call('GET', '/api/team/interviews')).status).toBe(403);
    expect((await c.call('GET', '/api/eval')).status).toBe(403);
    expect((await c.call('GET', '/api/dev')).status).toBe(403);
  });

  it('a Google/dev sign-in can never obtain the grader flag', async () => {
    const app = makeApp({ CLASS_KEY: KEY });
    const c = client(app);
    const signed = await c.call('POST', '/auth/dev', { email: 'ai-grader@grader.local', name: 'AI Grader' });
    expect(signed.status).toBe(200);
    expect(signed.body.account.grader).toBe(false);
    const me = await c.call('GET', '/api/me');
    expect(me.body.cap.exempt).toBe(false);
    expect(me.body.account.grader).toBe(false);
  });
});

describe('typed answers', () => {
  it('the server refuses a typed answer from any account except the grader', async () => {
    const app = makeApp({ CLASS_KEY: KEY });
    const user = client(app);
    await user.call('POST', '/auth/dev', { email: 'student@example.edu' });
    await user.call('POST', '/api/notice');
    const started = await user.call('POST', '/api/interviews', { questions: 1 });
    expect(started.status).toBe(201);
    const f = new FormData();
    f.set('turnId', started.body.turn.id);
    f.set('text', 'A typed answer from an ordinary account.');
    const denied = await user.call('POST', `/api/interviews/${started.body.interview.id}/answer`, undefined, f);
    expect(denied.status).toBe(403);
    expect(denied.body.error.code).toBe('forbidden');
  });

  it('grader flow: start, type answers including a follow-up, finish, report, history, delete, and go past the daily cap', async () => {
    const app = makeApp({ CLASS_KEY: KEY });
    const c = await graderClient(app);
    await c.call('POST', '/api/notice');
    const started = await c.call('POST', '/api/interviews', { targetRole: 'Data analyst', questions: 3, mode: 'practice' });
    expect(started.status).toBe(201);
    expect(started.body.cap.exempt).toBe(true);
    const id = started.body.interview.id;
    let turn = started.body.turn;
    const kinds: string[] = [];
    let n = 0;
    while (turn) {
      kinds.push(turn.kind);
      const f = new FormData();
      f.set('turnId', turn.id);
      f.set('text', `Typed answer ${++n}: I led the move to a new database and cut costs by 30 percent, and the client renewed the contract.`);
      const r = await c.call('POST', `/api/interviews/${id}/answer`, undefined, f);
      expect(r.status).toBe(200);
      turn = r.body.next;
    }
    expect(kinds).toContain('follow_up');
    const view = await c.call('GET', `/api/interviews/${id}`);
    expect(view.body.interview.status).toBe('completed');
    expect(view.body.turns.every((t: any) => t.answer?.audioKey === null)).toBe(true);
    const report = await c.call('POST', `/api/interviews/${id}/report`, {});
    expect(report.status).toBe(200);
    expect(report.body.report.status).toBe('ready');
    expect(report.body.report.answers.length).toBeGreaterThan(0);
    // No audio, so no delivery measures are made up.
    for (const a of report.body.report.answers) {
      expect(a.measures.answerLengthMs).toBeNull();
      expect(a.measures.timeToStartMs).toBeNull();
      expect(a.measures.wordsPerMinute).toBeNull();
      expect(a.measures.pauses).toBeNull();
      expect(a.signals).toEqual([]);
    }
    // History, then delete.
    const hist = await c.call('GET', '/api/interviews');
    expect(hist.body.interviews.some((i: any) => i.id === id)).toBe(true);
    expect((await c.call('DELETE', `/api/interviews/${id}`)).status).toBe(200);
    expect((await c.call('GET', '/api/interviews')).body.interviews.some((i: any) => i.id === id)).toBe(false);

    // Start many more interviews: 12 more main questions in one day, past the normal cap of 10.
    for (let i = 0; i < 12; i++) {
      const s = await c.call('POST', '/api/interviews', { questions: 1, mode: i % 2 ? 'interview' : 'practice' });
      expect(s.status).toBe(201);
      const f = new FormData();
      f.set('turnId', s.body.turn.id);
      f.set('text', `Typed answer in interview ${i}.`);
      expect((await c.call('POST', `/api/interviews/${s.body.interview.id}/answer`, undefined, f)).status).toBe(200);
      if (i === 0) {
        // One-way format accepts a typed answer as well.
        const ow = await c.call('POST', '/api/interviews', { questions: 1, format: 'one_way' });
        expect(ow.status).toBe(201);
        const of = new FormData();
        of.set('turnId', ow.body.turn.id);
        of.set('text', 'Typed answer in the one-way format.');
        expect((await c.call('POST', `/api/interviews/${ow.body.interview.id}/answer`, undefined, of)).status).toBe(200);
      }
    }
    const me = await c.call('GET', '/api/me');
    expect(me.body.cap.exempt).toBe(true);
  });
});
