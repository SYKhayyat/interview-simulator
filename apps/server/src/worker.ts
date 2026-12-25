// Cloudflare Workers entry: D1 + R2 + static assets.
import { Simulator } from '@isim/core';
import { D1Driver, type D1Like, R2BlobStore, type R2Like, SqlRepository, buildStrategies } from '@isim/adapters';
import { SECURITY_HEADERS, createApp } from './app.ts';
import { configFromEnv } from './config.ts';

interface Bindings {
  DB: D1Like;
  BLOBS: R2Like;
  ASSETS: { fetch(req: Request): Promise<Response> };
  [k: string]: unknown;
}

interface ExecutionContext {
  waitUntil(p: Promise<unknown>): void;
}

// The string variables of one deployment never change while an isolate lives,
// so they are read once per env object.
const varsCache = new WeakMap<object, Record<string, string>>();
function varsOf(env: Bindings): Record<string, string> {
  let v = varsCache.get(env);
  if (!v) {
    v = Object.fromEntries(Object.entries(env).filter(([, x]) => typeof x === 'string')) as Record<string, string>;
    varsCache.set(env, v);
  }
  return v;
}

export default {
  async fetch(req: Request, env: Bindings, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(req.url);
    if (!url.pathname.startsWith('/api/') && !url.pathname.startsWith('/auth/') && url.pathname !== '/healthz'
      && url.pathname !== '/grader' && !url.pathname.startsWith('/grader/')) {
      const res = await env.ASSETS.fetch(req);
      const out = new Response(res.body, res);
      for (const [k, v] of Object.entries(SECURITY_HEADERS)) out.headers.set(k, v);
      // A share link is the app's own page, but the token in its address must not
      // leave in a Referer, be kept by a cache, or be indexed.
      if (url.pathname.startsWith('/share/')) {
        out.headers.set('referrer-policy', 'no-referrer');
        out.headers.set('x-robots-tag', 'noindex');
        out.headers.set('cache-control', 'no-store');
      }
      return out;
    }
    // Built per request on purpose (AUDIT 1.6): every piece of state that two
    // requests share lives in D1 (claims, rate windows, interview rows), so two
    // isolates serving the same user agree without any module-level memory.
    // Construction is a handful of object allocations, no I/O.
    const vars = varsOf(env);
    const repo = new SqlRepository(new D1Driver(env.DB));
    const s = buildStrategies(vars, repo);
    const sim = new Simulator({ repo, blobs: new R2BlobStore(env.BLOBS), ...s });
    const res = await createApp({ sim, repo, ...configFromEnv(vars, s) }).fetch(req);
    // AI call logs are written in the background; keep the isolate alive for them.
    ctx.waitUntil(sim.drain());
    return res;
  },
};
