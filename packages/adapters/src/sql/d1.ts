// Cloudflare D1 driver. Typed structurally so the package needs no Workers types.
import type { SqlDriver, SqlValue } from './repository.ts';

export interface D1Like {
  prepare(sql: string): {
    bind(...values: unknown[]): { all<T>(): Promise<{ results: T[] }>; run(): Promise<unknown> };
  };
}

export class D1Driver implements SqlDriver {
  constructor(private readonly db: D1Like) {}
  async all<T = Record<string, unknown>>(sql: string, params: SqlValue[] = []) {
    return (await this.db.prepare(sql).bind(...params).all<T>()).results;
  }
  async run(sql: string, params: SqlValue[] = []) {
    await this.db.prepare(sql).bind(...params).run();
  }
}
