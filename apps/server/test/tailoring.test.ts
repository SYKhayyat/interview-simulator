import { describe, expect, it } from 'vitest';
import { MAX_POSTING_CHARS } from '@isim/core';
import { createNodeSimulator } from '@isim/adapters/node';
import { createApp } from '../src/app.ts';
import { configFromEnv } from '../src/config.ts';

const POSTING = `Software Engineering Intern (Summer)
You will debug production issues with two engineers, write the tests that catch them, and
explain tradeoffs to a product manager who does not code. You will ask for help early.`;

function makeApp() {
  const env = { LLM_PROVIDER: 'mock', STT_PROVIDER: 'mock', AUTH_DEV: '1' };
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

describe('job posting over HTTP', () => {
  it('needs a session, and the CSRF header, on the job posting route', async () => {
    const app = makeApp();
    // The CSRF check comes first, so a headerless POST is refused before the session is looked at.
    expect((await app.request('/api/job-posting', { method: 'POST' })).status).toBe(403);
    expect((await app.request('/api/job-posting', { method: 'POST', headers: { 'x-requested-with': 'isim' } })).status).toBe(401);
    const c = client(app);
    await c.signIn('s@example.edu');
    const noHeader = await app.request('/api/job-posting', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
    expect(noHeader.status).toBe(403);
  });

  it('reads a posting, then starts an interview that keeps its competencies', async () => {
    const c = client(makeApp());
    await c.signIn('s@example.edu');
    await c.call('POST', '/api/notice');

    const read = await c.call('POST', '/api/job-posting', { posting: POSTING });
    expect(read.status).toBe(200);
    expect(read.body.roleTitle).toBe('Software Engineering Intern');
    expect(read.body.competencies.length).toBeGreaterThanOrEqual(4);

    const started = await c.call('POST', '/api/interviews', {
      targetRole: '', mode: 'practice', questions: 1,
      roleTitle: read.body.roleTitle, competencies: read.body.competencies,
    });
    expect(started.status).toBe(201);
    expect(started.body.interview.competencies).toEqual(read.body.competencies);
    expect(started.body.interview.targetRole).toBe('Software Engineering Intern');
  });

  it('refuses a posting that is empty or too long', async () => {
    const c = client(makeApp());
    await c.signIn('s@example.edu');
    expect((await c.call('POST', '/api/job-posting', { posting: '' })).status).toBe(400);
    expect((await c.call('POST', '/api/job-posting', { posting: 'x'.repeat(MAX_POSTING_CHARS + 1) })).status).toBe(400);
    expect((await c.call('POST', '/api/job-posting', {})).status).toBe(400);
  });
});
