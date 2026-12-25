// Node wiring: node:sqlite + filesystem (or memory) blobs + env strategies.
// Used by the local server, the CLI, the MCP server and the tests.
import { existsSync, mkdirSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { type BlobStore, type Clock, type IdGenerator, Simulator, type SimulatorDeps } from '@isim/core';
import { MemoryBlobStore } from './blob/stores.ts';
import { FsBlobStore } from './blob/fs.ts';
import { type Env, buildStrategies } from './registry.ts';
import { SqlRepository } from './sql/repository.ts';
import { NodeSqliteDriver } from './sql/node-sqlite.ts';

export const MIGRATIONS_DIR = join(dirname(fileURLToPath(import.meta.url)), '../../../migrations');

export function migrationSql(dir = MIGRATIONS_DIR): string[] {
  return readdirSync(dir).filter((f) => f.endsWith('.sql')).sort().map((f) => readFileSync(join(dir, f), 'utf8'));
}

export interface NodeOptions {
  env?: Env;
  /** SQLite file, or ":memory:" (default). */
  db?: string;
  /** Directory for recordings; memory when omitted. */
  blobDir?: string;
  clock?: Clock;
  ids?: IdGenerator;
  overrides?: Partial<SimulatorDeps>;
}

export function createNodeSimulator(o: NodeOptions = {}) {
  if (o.db && o.db !== ':memory:') mkdirSync(dirname(o.db), { recursive: true });
  const driver = new NodeSqliteDriver(o.db ?? ':memory:');
  driver.migrate(migrationSql());
  const repo = new SqlRepository(driver);
  const blobs: BlobStore = o.blobDir ? new FsBlobStore(o.blobDir) : new MemoryBlobStore();
  const s = buildStrategies(o.env ?? {}, repo, { clock: o.clock, ids: o.ids });
  const sim = new Simulator({ repo, blobs, ...s, ...o.overrides });
  return { sim, repo, blobs, driver, strategies: s };
}

/** Loads KEY=value lines from .env and .dev.vars in `dir` into `env`, without overriding what is set. */
export function loadEnvFiles(env: Record<string, string | undefined> = process.env, dir = process.cwd()): void {
  for (const f of ['.env', '.dev.vars']) {
    const p = resolve(dir, f);
    if (!existsSync(p)) continue;
    let text: string;
    try { text = readFileSync(p, 'utf8'); } catch { continue; }
    for (const line of text.split('\n')) {
      const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
      if (m && env[m[1]!] === undefined) env[m[1]!] = m[2]!.replace(/^["']|["']$/g, '');
    }
  }
}
