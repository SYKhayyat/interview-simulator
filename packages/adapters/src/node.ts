// Node wiring: node:sqlite + filesystem (or memory) blobs + env strategies.
// Used by the local server, the CLI, the MCP server and the tests.
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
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
  const driver = new NodeSqliteDriver(o.db ?? ':memory:');
  driver.migrate(migrationSql());
  const repo = new SqlRepository(driver);
  const blobs: BlobStore = o.blobDir ? new FsBlobStore(o.blobDir) : new MemoryBlobStore();
  const s = buildStrategies(o.env ?? {}, repo, { clock: o.clock, ids: o.ids });
  const sim = new Simulator({ repo, blobs, ...s, ...o.overrides });
  return { sim, repo, blobs, driver, strategies: s };
}
