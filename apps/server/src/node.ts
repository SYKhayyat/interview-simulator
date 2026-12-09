// Local / self-hosted entry: node:sqlite + files on disk. `npm run dev`.
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { serve } from '@hono/node-server';
import { serveStatic } from '@hono/node-server/serve-static';
import { createNodeSimulator } from '@isim/adapters/node';
import { createApp } from './app.ts';
import { configFromEnv } from './config.ts';

// Load .env / .dev.vars without a dependency.
for (const f of ['.env', '.dev.vars']) {
  const p = resolve(process.cwd(), f);
  if (!existsSync(p)) continue;
  for (const line of readFileSync(p, 'utf8').split('\n')) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (m && process.env[m[1]!] === undefined) process.env[m[1]!] = m[2]!.replace(/^["']|["']$/g, '');
  }
}

const env = process.env as Record<string, string | undefined>;
const dataDir = resolve(env.DATA_DIR ?? 'data');
const { sim, repo, strategies } = createNodeSimulator({ env, db: join(dataDir, 'isim.sqlite'), blobDir: join(dataDir, 'blobs') });
const app = createApp({ sim, repo, ...configFromEnv(env, strategies) });

const web = resolve(env.WEB_DIST ?? join(import.meta.dirname, '../../web/dist'));
if (existsSync(web)) {
  app.use('/*', serveStatic({ root: web }));
  app.get('*', serveStatic({ path: join(web, 'index.html') }));
}

const port = Number(env.PORT ?? 8787);
serve({ fetch: app.fetch, port }, () => {
  console.log(`Interview Simulator on http://localhost:${port}  (LLM ${strategies.interviewer.id}, STT ${strategies.stt.provider}, analyzer ${strategies.analyzer.id})`);
});
