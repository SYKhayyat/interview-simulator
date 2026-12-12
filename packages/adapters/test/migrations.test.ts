import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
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
