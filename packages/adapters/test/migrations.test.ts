import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { turnType } from '@isim/core';
import { createNodeSimulator } from '../src/node.ts';

it('a database file opens again after its migrations ran', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'isim-'));
  try {
    const open = () => createNodeSimulator({ env: { LLM_PROVIDER: 'mock', STT_PROVIDER: 'mock' }, db: join(dir, 'a.db') });
    const first = open();
    const a = await first.sim.acceptNotice(await first.sim.signIn({ subject: 's', email: 'a@example.edu', name: 'A' }));
    const { interview } = await first.sim.start(a, { questions: 4, mode: 'interview' });
    expect(await open().repo.getInterview(interview.id)).toMatchObject({ questions: 4, mode: 'interview' });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

it('a turn saved before question types existed still loads, and reads as behavioral', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'isim-'));
  try {
    const open = () => createNodeSimulator({ env: { LLM_PROVIDER: 'mock', STT_PROVIDER: 'mock' }, db: join(dir, 'b.db') });
    const first = open();
    const a = await first.sim.acceptNotice(await first.sim.signIn({ subject: 's', email: 'a@example.edu', name: 'A' }));
    const { interview } = await first.sim.start(a, { questions: 1 });
    // Exactly what the old code wrote: no question_type, no theme.
    first.driver.db.exec(`INSERT INTO turns (id, interview_id, idx, kind, main_index, prompt, asked_at, answer) VALUES ('old-1', '${interview.id}', 99, 'question', 5, 'Tell me about a time you led something.', '2026-01-01T00:00:00Z', NULL)`);
    const old = (await first.repo.listTurns(interview.id)).find((t) => t.id === 'old-1')!;
    expect(old.type).toBeNull();
    expect(old.theme).toBeNull();
    expect(old.reply).toBeNull();
    expect(turnType(old)).toBe('behavioral');
    expect((await open().repo.listTurns(interview.id)).some((t) => t.id === 'old-1')).toBe(true);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
