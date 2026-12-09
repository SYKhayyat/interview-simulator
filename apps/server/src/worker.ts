// Cloudflare Workers entry: D1 + R2 + static assets.
import { Simulator } from '@isim/core';
import { D1Driver, type D1Like, R2BlobStore, type R2Like, SqlRepository, buildStrategies } from '@isim/adapters';
import { createApp } from './app.ts';
import { configFromEnv } from './config.ts';

interface Bindings {
  DB: D1Like;
  BLOBS: R2Like;
  ASSETS: { fetch(req: Request): Promise<Response> };
  [k: string]: unknown;
}

export default {
  async fetch(req: Request, env: Bindings): Promise<Response> {
    const url = new URL(req.url);
    if (!url.pathname.startsWith('/api/') && !url.pathname.startsWith('/auth/') && url.pathname !== '/healthz') {
      return env.ASSETS.fetch(req);
    }
    const vars = Object.fromEntries(Object.entries(env).filter(([, v]) => typeof v === 'string')) as Record<string, string>;
    const repo = new SqlRepository(new D1Driver(env.DB));
    const s = buildStrategies(vars, repo);
    const sim = new Simulator({ repo, blobs: new R2BlobStore(env.BLOBS), ...s });
    return createApp({ sim, repo, ...configFromEnv(vars, s) }).fetch(req);
  },
};
