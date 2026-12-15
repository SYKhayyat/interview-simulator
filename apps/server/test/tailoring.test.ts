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

describe('job posting and story bank over HTTP', () => {
  it('needs a session, and the CSRF header, on every new route', async () => {
    const app = makeApp();
    expect((await app.request('/api/stories')).status).toBe(401);
    // The CSRF check comes first, so a headerless POST is refused before the session is looked at.
    expect((await app.request('/api/job-posting', { method: 'POST' })).status).toBe(403);
    expect((await app.request('/api/job-posting', { method: 'POST', headers: { 'x-requested-with': 'isim' } })).status).toBe(401);
    const c = client(app);
    await c.signIn('s@example.edu');
    const noHeader = await app.request('/api/stories', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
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

  it('adds, edits, saves from an answer and deletes a story, and keeps them per account', async () => {
    const app = makeApp();
    const a = client(app), b = client(app);
    await a.signIn('a@example.edu'); await b.signIn('b@example.edu');
    await a.call('POST', '/api/notice');

    const added = await a.call('POST', '/api/stories', { text: 'We missed a deadline because nobody owned the build. I took it over.' });
    expect(added.status).toBe(201);
    const id = added.body.story.id;
    expect((await a.call('GET', '/api/stories')).body.stories).toHaveLength(1);

    const edited = await a.call('PUT', `/api/stories/${id}`, { title: 'The build nobody owned', text: added.body.story.text, themes: ['conflict'] });
    expect(edited.body.story).toMatchObject({ title: 'The build nobody owned', themes: ['conflict'] });

    // Another account sees nothing and can change nothing.
    expect((await b.call('GET', '/api/stories')).body.stories).toHaveLength(0);
    expect((await b.call('PUT', `/api/stories/${id}`, { text: 'Someone else writes here now.' })).status).toBe(404);
    expect((await b.call('DELETE', `/api/stories/${id}`)).status).toBe(404);

    // The story that came from an answer keeps the answer's words.
    const started = await a.call('POST', '/api/interviews', { questions: 1 });
    const id2 = started.body.interview.id;
    let turn = started.body.turn;
    const form = new FormData();
    form.set('turnId', turn.id);
    form.set('recordingMs', '40000');
    form.set('text', 'I rebuilt the release checklist after our Friday release broke.');
    const reply = await a.call('POST', `/api/interviews/${id2}/answer`, undefined, form);
    expect(reply.status).toBe(200);
    const saved = await a.call('POST', `/api/interviews/${id2}/turns/${turn.id}/story`, { themes: ['failure'] });
    expect(saved.status).toBe(201);
    expect(saved.body.story).toMatchObject({ sourceInterviewId: id2, sourceTurnId: turn.id, themes: ['failure'] });
    expect(saved.body.story.text).toContain('release checklist');

    // Deleting the interview keeps the story and cuts the link.
    expect((await a.call('DELETE', `/api/interviews/${id2}/permanently`)).status).toBe(200);
    const after = (await a.call('GET', '/api/stories')).body.stories.find((s: { id: string }) => s.id === saved.body.story.id);
    expect(after.sourceInterviewId).toBeNull();

    expect((await a.call('DELETE', `/api/stories/${id}`)).status).toBe(200);
    expect((await a.call('GET', '/api/stories')).body.stories).toHaveLength(1);
  });

  it('a story too short to be one is a 400 with a message the user can act on', async () => {
    const c = client(makeApp());
    await c.signIn('s@example.edu');
    const r = await c.call('POST', '/api/stories', { text: 'short' });
    expect(r.status).toBe(400);
    expect(r.body.error.message).toMatch(/Write the story first/);
  });
});
