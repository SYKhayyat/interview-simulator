import { describe, expect, it } from 'vitest';
import { createNodeSimulator } from '@isim/adapters/node';
import { createApp } from '../src/app.ts';
import { configFromEnv } from '../src/config.ts';

function makeApp() {
  const env = { LLM_PROVIDER: 'mock', STT_PROVIDER: 'mock', AUTH_DEV: '1' };
  const { sim, repo, strategies } = createNodeSimulator({ env });
  return createApp({ sim, repo, ...configFromEnv(env, strategies) });
}

const ANSWER = 'Um, last spring our Robotics app missed a deadline. I set up daily check-ins and we shipped two days later.';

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
  return { call };
}

/** Signed in with the notice accepted: an account that may start an interview. */
async function ready(email: string) {
  const c = client(makeApp());
  await c.call('POST', '/auth/dev', { email });
  await c.call('POST', '/api/notice');
  return c;
}

type Browser = { call: (method: string, path: string, body?: unknown, form?: FormData) => Promise<{ status: number; body: any }> };

/** One finished interview of one question: its id, and the question a drill would repeat. */
async function oneQuestionInterview(c: Browser) {
  const started = await c.call('POST', '/api/interviews', { targetRole: 'Data analyst', questions: 1 });
  expect(started.status).toBe(201);
  const id = started.body.interview.id as string;
  for (let turn: { id: string } | null = started.body.turn; turn;) {
    const form = new FormData();
    form.set('turnId', turn.id);
    form.set('recordingMs', '45000');
    form.set('audio', new Blob([ANSWER], { type: 'text/plain' }), 'a.txt');
    turn = (await c.call('POST', `/api/interviews/${id}/answer`, undefined, form)).body.next;
  }
  const view = await c.call('GET', `/api/interviews/${id}`);
  expect(view.body.interview.status).toBe('completed');
  return { id, turn: view.body.turns[0] as { id: string; prompt: string } };
}

describe('Drill routes', () => {
  it('starts a drill from a question, and serves its comparison at its own endpoint', async () => {
    const owner = await ready('owner@example.edu');
    const { id, turn } = await oneQuestionInterview(owner);
    const started = await owner.call('POST', '/api/interviews', { drillOf: { interviewId: id, turnId: turn.id } });
    expect(started.status).toBe(201);
    expect(started.body.interview).toMatchObject({ drillInterviewId: id, drillTurnId: turn.id, questions: 1, mode: 'practice' });
    expect(started.body.turn.prompt).toBe(turn.prompt);
    const comparison = await owner.call('GET', `/api/interviews/${started.body.interview.id}/drill`);
    expect(comparison.status).toBe(200);
    expect(comparison.body.comparison.question).toBe(turn.prompt);
    expect(comparison.body.comparison.attempts.map((a: { interviewId: string }) => a.interviewId))
      .toEqual([id, started.body.interview.id]);
    // An ordinary interview has nothing to compare, and says so rather than failing.
    const plain = await owner.call('GET', `/api/interviews/${id}/drill`);
    expect(plain.status).toBe(200);
    expect(plain.body.comparison).toBeNull();
  });

  it("refuses another account's interview, for starting a drill and for reading the comparison", async () => {
    const owner = await ready('owner@example.edu');
    const other = await ready('other@example.edu');
    const { id, turn } = await oneQuestionInterview(owner);
    const started = await owner.call('POST', '/api/interviews', { drillOf: { interviewId: id, turnId: turn.id } });
    const drillId = started.body.interview.id as string;
    expect((await other.call('POST', '/api/interviews', { drillOf: { interviewId: id, turnId: turn.id } })).status).toBe(404);
    expect((await other.call('GET', `/api/interviews/${drillId}/drill`)).status).toBe(404);
    expect((await other.call('GET', `/api/interviews/${id}`)).status).toBe(404);
    // And the owner still has both.
    expect((await owner.call('GET', `/api/interviews/${drillId}/drill`)).status).toBe(200);
  });
});
