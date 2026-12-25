import type { buildStrategies, Env } from '@isim/adapters';
import type { AppDeps } from './app.ts';

/** The app's own variables; anything else in the environment (PATH, HOME…) is not shown. */
const APP_VARS = /^(LLM|REPORT|STT|TTS|VOCABULARY|INTERVIEWER|ANALYZER|DAILY_QUESTIONS|CAP_TIME_ZONE|TEAM_EMAILS|INSTRUCTOR_EMAILS|ADMIN_EMAILS|GIT_COMMIT|GIT_DIRTY|GOOGLE|AUTH_DEV|PUBLIC_URL|DEV_PASSWORD|CLASS_KEY|SAMPLE_INTERVIEW_ID|DATA_DIR|WEB_DIST|PORT|[A-Z]+_API_KEY)\b|^(LLM|REPORT|STT|TTS|GOOGLE|JUDGE|EVAL_AUDIO)_/;

export function configFromEnv(env: Env, s: ReturnType<typeof buildStrategies>): Omit<AppDeps, 'sim' | 'repo'> {
  return {
    tts: s.tts,
    sttKeepsFillers: s.stt.keepsFillers,
    google: env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET ? { clientId: env.GOOGLE_CLIENT_ID, clientSecret: env.GOOGLE_CLIENT_SECRET } : null,
    devAuth: env.AUTH_DEV === '1',
    publicUrl: env.PUBLIC_URL || undefined,
    classKey: env.CLASS_KEY?.trim() || null,
    devPassword: env.DEV_PASSWORD?.trim() || null,
    sampleInterviewId: env.SAMPLE_INTERVIEW_ID?.trim() || null,
    envKeys: Object.keys(env).filter((k) => APP_VARS.test(k) && env[k]).sort(),
    info: { interviewer: s.interviewer.id, analyzer: s.analyzer.id, stt: `${s.stt.provider}/${s.stt.model}`, tts: s.tts ? `${s.tts.provider}/${s.tts.model}` : 'browser', vocabulary: s.vocabulary?.id ?? 'off' },
  };
}
