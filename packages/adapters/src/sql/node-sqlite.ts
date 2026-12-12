// node:sqlite driver for local runs and tests (Node 22.5+). ":memory:" works.
import { DatabaseSync } from 'node:sqlite';
import type { SqlDriver, SqlStatement, SqlValue } from './repository.ts';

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
    return { changes: Number(this.db.prepare(sql).run(...params).changes) };
  }
  /** Synchronous, so no other statement can interleave between BEGIN and COMMIT. */
  async batch(statements: SqlStatement[]) {
    if (!statements.length) return;
    this.db.exec('BEGIN');
    try {
      for (const s of statements) this.db.prepare(s.sql).run(...(s.params ?? []));
      this.db.exec('COMMIT');
    } catch (e) {
      this.db.exec('ROLLBACK');
      throw e;
    }
  }
  /** Applies every migration file's SQL, on every start: they are idempotent once columns that exist are left out. */
  migrate(sqlFiles: string[]) {
    for (const sql of sqlFiles) {
      this.db.exec(sql.replace(/ALTER TABLE (\w+) ADD COLUMN (\w+)[^;]*;/g, (statement, table: string, column: string) =>
        (this.db.prepare(`PRAGMA table_info(${table})`).all().some((c) => c.name === column) ? '' : statement)));
    }
  }
}
