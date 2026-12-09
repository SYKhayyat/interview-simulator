import type { buildStrategies, Env } from '@isim/adapters';
import type { AppDeps } from './app.ts';

export function configFromEnv(env: Env, s: ReturnType<typeof buildStrategies>): Omit<AppDeps, 'sim' | 'repo'> {
  return {
    tts: s.tts,
    sttKeepsFillers: s.stt.keepsFillers,
    google: env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET ? { clientId: env.GOOGLE_CLIENT_ID, clientSecret: env.GOOGLE_CLIENT_SECRET } : null,
    devAuth: env.AUTH_DEV === '1',
    publicUrl: env.PUBLIC_URL || undefined,
    info: { interviewer: s.interviewer.id, analyzer: s.analyzer.id, stt: `${s.stt.provider}/${s.stt.model}` },
  };
}
