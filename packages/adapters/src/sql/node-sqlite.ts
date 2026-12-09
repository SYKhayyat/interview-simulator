// node:sqlite driver for local runs and tests (Node 22.5+). ":memory:" works.
import { DatabaseSync } from 'node:sqlite';
import type { SqlDriver, SqlValue } from './repository.ts';

export class NodeSqliteDriver implements SqlDriver {
  readonly db: DatabaseSync;
  constructor(path = ':memory:') {
    this.db = new DatabaseSync(path);
    this.db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
  }
  async all<T = Record<string, unknown>>(sql: string, params: SqlValue[] = []) {
    return this.db.prepare(sql).all(...params) as T[];
  }
  async run(sql: string, params: SqlValue[] = []) {
    this.db.prepare(sql).run(...params);
  }
  /** Applies every migration file's SQL (they are idempotent). */
  migrate(sqlFiles: string[]) {
    for (const sql of sqlFiles) this.db.exec(sql);
  }
}
