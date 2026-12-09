// Opens the same Simulator the web server uses, in-process: node:sqlite in
// DATA_DIR (default apps/server/data, the dev server's) and providers from env,
// then .env / .dev.vars in the current directory, then in apps/server.
// Typed answers go through the identical core path as voice answers minus STT.
import { join, resolve } from 'node:path';
import type { Account } from '@isim/core';
import { createNodeSimulator, loadEnvFiles } from '@isim/adapters/node';

const SERVER_DIR = resolve(import.meta.dirname, '../../server');

/** The person at the terminal. Staff, because they own the database file anyway. */
export const OPERATOR = { subject: 'local:operator', email: 'operator@localhost', name: 'Local operator' };

export type Local = ReturnType<typeof createNodeSimulator> & { account: Account };

export async function openLocal(opts: { memory?: boolean; env?: Record<string, string | undefined> } = {}): Promise<Local> {
  loadEnvFiles();
  loadEnvFiles(process.env, SERVER_DIR);
  const env = { ...process.env, ...opts.env } as Record<string, string | undefined>;
  env.TEAM_EMAILS = [env.TEAM_EMAILS, OPERATOR.email].filter(Boolean).join(',');
  const dataDir = env.DATA_DIR ? resolve(env.DATA_DIR) : join(SERVER_DIR, 'data');
  const local = createNodeSimulator({
    env,
    db: opts.memory ? ':memory:' : join(dataDir, 'isim.sqlite'),
    blobDir: opts.memory ? undefined : join(dataDir, 'blobs'),
  });
  let account = await local.sim.signIn(OPERATOR);
  if (!account.noticeAcceptedAt) account = await local.sim.acceptNotice(account);
  return { ...local, account };
}
