// Cloudflare D1 driver. Typed structurally so the package needs no Workers types.
import type { SqlDriver, SqlStatement, SqlValue } from './repository.ts';

interface D1Bound { all<T>(): Promise<{ results: T[] }>; run(): Promise<{ meta?: { changes?: number } }> }

export interface D1Like {
  prepare(sql: string): { bind(...values: unknown[]): D1Bound };
  batch(statements: D1Bound[]): Promise<unknown[]>;
}

export class D1Driver implements SqlDriver {
  constructor(private readonly db: D1Like) {}
  async all<T = Record<string, unknown>>(sql: string, params: SqlValue[] = []) {
    return (await this.db.prepare(sql).bind(...params).all<T>()).results;
  }
  async run(sql: string, params: SqlValue[] = []) {
    const r = await this.db.prepare(sql).bind(...params).run();
    return { changes: Number(r?.meta?.changes ?? 0) };
  }
  /** D1 runs a batch as one implicit transaction: all statements commit or none do. */
  async batch(statements: SqlStatement[]) {
    if (statements.length) await this.db.batch(statements.map((s) => this.db.prepare(s.sql).bind(...(s.params ?? []))));
  }
}
