// Builds every strategy from plain env vars. The one place that knows which
// providers exist; Workers, Node, the CLI and the MCP server all call it.
import {
  type AiCallSink, type AnalyzerStrategy, backgroundSink, type Clock, type CompetencyExtractor, HybridAnalyzer, type IdGenerator, type InterviewerStrategy, type JudgeStrategy, LlmJudge, type BuildInfo,
  LlmCompetencyExtractor, LlmInterviewer, type LlmStrategy, LlmReplier, LlmVocabulary, loggedLlm, loggedTts, type Repository, type Role, type RolePolicy, RuleAnalyzer,
  ScriptedInterviewer, type SimulatorConfig, type SttStrategy, type TtsStrategy, type VocabularyStrategy, withFallback,
} from '@isim/core';
import { AnthropicLlm, COMPATIBLE_PRESETS, GeminiLlm, OpenAiCompatibleLlm } from './llm/providers.ts';
import { MockLlm } from './llm/mock.ts';
import { buildDecider } from './llm/decider.ts';
import { DeepgramStt, MockStt, WhisperStt } from './speech/stt.ts';
import { DeepgramTts, MockTts, OpenAiTts } from './speech/tts.ts';
import type { FetchLike } from './llm/http.ts';
import { HttpPageFetcher } from './page-fetcher.ts';

export type Env = Record<string, string | undefined>;

const DEFAULT_MODELS: Record<string, string> = {
  gemini: 'gemini-3.5-flash-lite',
  anthropic: 'claude-haiku-4-5',
  openai: 'gpt-5-mini',
};

const keyFor = (env: Env, provider: string) => env[`${provider.toUpperCase()}_API_KEY`] ?? env.LLM_API_KEY ?? '';

/** Picks the provider to use when none is named: the first one with a key, else mock. */
export function defaultLlmProvider(env: Env): string {
  for (const p of ['gemini', 'anthropic', 'openai', 'deepseek']) if (keyFor(env, p)) return p;
  return 'mock';
}

export function buildLlm(env: Env, prefix = 'LLM', fetchImpl?: FetchLike): LlmStrategy {
  const provider = (env[`${prefix}_PROVIDER`] ?? (prefix === 'LLM' ? defaultLlmProvider(env) : env.LLM_PROVIDER ?? defaultLlmProvider(env))).toLowerCase();
  const model = env[`${prefix}_MODEL`] ?? (prefix !== 'LLM' && !env[`${prefix}_PROVIDER`] ? env.LLM_MODEL : undefined);
  const baseUrl = env[`${prefix}_BASE_URL`];
  const priceIn = env[`${prefix}_PRICE_IN`], priceOut = env[`${prefix}_PRICE_OUT`];
  const price: [number, number] | undefined = priceIn && priceOut ? [Number(priceIn), Number(priceOut)] : undefined;
  const common = { apiKey: keyFor(env, provider), baseUrl, price, fetch: fetchImpl, reasoning: env[`${prefix}_REASONING`] };
  switch (provider) {
    case 'mock': return new MockLlm();
    case 'gemini': return new GeminiLlm({ ...common, model: model ?? DEFAULT_MODELS.gemini! });
    case 'anthropic': case 'claude': return new AnthropicLlm({ ...common, apiKey: keyFor(env, 'anthropic'), model: model ?? DEFAULT_MODELS.anthropic! });
    case 'openai': return new OpenAiCompatibleLlm({ ...common, model: model ?? DEFAULT_MODELS.openai! });
    default: {
      const preset = COMPATIBLE_PRESETS[provider];
      if (!preset && !baseUrl) throw new Error(`Unknown ${prefix}_PROVIDER "${provider}". Use gemini, anthropic, openai, mock, ${Object.keys(COMPATIBLE_PRESETS).join(', ')}, or set ${prefix}_BASE_URL.`);
      return new OpenAiCompatibleLlm({
        ...common, name: provider, baseUrl: baseUrl ?? preset!.baseUrl, model: model ?? preset?.model ?? 'default', jsonMode: preset?.jsonMode,
      });
    }
  }
}

export function buildStt(env: Env, fetchImpl?: FetchLike): SttStrategy {
  const provider = (env.STT_PROVIDER ?? (env.DEEPGRAM_API_KEY ? 'deepgram' : env.OPENAI_API_KEY ? 'openai' : 'mock')).toLowerCase();
  switch (provider) {
    case 'deepgram': return new DeepgramStt({ apiKey: env.DEEPGRAM_API_KEY ?? '', model: env.STT_MODEL, fetch: fetchImpl });
    case 'openai': return new WhisperStt({ apiKey: env.OPENAI_API_KEY ?? '', model: env.STT_MODEL, baseUrl: env.STT_BASE_URL, fetch: fetchImpl });
    case 'groq': return new WhisperStt({ name: 'groq', apiKey: env.GROQ_API_KEY ?? '', model: env.STT_MODEL ?? 'whisper-large-v3-turbo', baseUrl: env.STT_BASE_URL ?? 'https://api.groq.com/openai/v1', usdPerMinute: 0.04 / 60, fetch: fetchImpl });
    case 'local': return new WhisperStt({ name: 'local', apiKey: '', model: env.STT_MODEL ?? 'whisper-1', baseUrl: env.STT_BASE_URL ?? 'http://localhost:8000/v1', usdPerMinute: 0, fetch: fetchImpl });
    case 'mock': return new MockStt();
    default: throw new Error(`Unknown STT_PROVIDER "${provider}". Use deepgram, openai, groq, local or mock.`);
  }
}

/** Null means "the browser speaks" (the default and cheapest). */
export function buildTts(env: Env, fetchImpl?: FetchLike): TtsStrategy | null {
  const provider = (env.TTS_PROVIDER ?? 'browser').toLowerCase();
  switch (provider) {
    case 'browser': return null;
    case 'openai': return new OpenAiTts({ apiKey: env.OPENAI_API_KEY ?? '', model: env.TTS_MODEL, voice: env.TTS_VOICE, fetch: fetchImpl });
    case 'deepgram': return new DeepgramTts({ apiKey: env.DEEPGRAM_API_KEY ?? '', model: env.TTS_MODEL, voice: env.TTS_VOICE, fetch: fetchImpl });
    case 'mock': return new MockTts();
    default: throw new Error(`Unknown TTS_PROVIDER "${provider}". Use browser, openai, deepgram or mock.`);
  }
}

export function buildInterviewer(env: Env, llm: LlmStrategy): InterviewerStrategy {
  const kind = (env.INTERVIEWER ?? 'llm').toLowerCase();
  if (kind === 'scripted') return new ScriptedInterviewer();
  if (kind === 'llm') return new LlmInterviewer(llm);
  throw new Error(`Unknown INTERVIEWER "${kind}". Use llm or scripted.`);
}

export function buildAnalyzer(env: Env, llm: LlmStrategy): AnalyzerStrategy {
  const kind = (env.ANALYZER ?? 'hybrid').toLowerCase();
  if (kind === 'rules') return new RuleAnalyzer();
  if (kind === 'hybrid') return new HybridAnalyzer(llm);
  if (kind === 'audio') return new HybridAnalyzer(llm, { listens: true });
  throw new Error(`Unknown ANALYZER "${kind}". Use hybrid, audio or rules.`);
}

/** Which commit this deploy runs, passed in by the deploy script. */
export function buildInfo(env: Env): BuildInfo {
  return { commit: env.GIT_COMMIT || null, dirty: env.GIT_DIRTY === '1' || env.GIT_DIRTY === 'true' };
}

/** Which words to tell the transcriber to expect. Null means none. */
export function buildVocabulary(env: Env, llm: LlmStrategy): VocabularyStrategy | undefined {
  const kind = (env.VOCABULARY ?? 'llm').toLowerCase();
  if (kind === 'off') return undefined;
  if (kind === 'llm') return new LlmVocabulary(llm);
  throw new Error(`Unknown VOCABULARY "${kind}". Use llm or off.`);
}

/** Reads a pasted job posting into skills. Undefined: the interview starts without them. */
export function buildExtractor(env: Env, llm: LlmStrategy): CompetencyExtractor | undefined {
  const kind = (env.EXTRACTOR ?? 'llm').toLowerCase();
  if (kind === 'off') return undefined;
  if (kind === 'llm') return new LlmCompetencyExtractor(llm);
  throw new Error(`Unknown EXTRACTOR "${kind}". Use llm or off.`);
}

export function emailRoles(env: Env): RolePolicy {
  const list = (v?: string) => new Set((v ?? '').split(/[,\s]+/).map((e) => e.trim().toLowerCase()).filter(Boolean));
  const instructors = list(env.INSTRUCTOR_EMAILS), team = list(env.TEAM_EMAILS), admins = list(env.ADMIN_EMAILS);
  return {
    isAdmin: (email: string) => admins.has(email.toLowerCase()),
    roleFor(email: string): Role {
      const e = email.toLowerCase();
      return instructors.has(e) ? 'instructor' : team.has(e) ? 'team' : 'user';
    },
  };
}

export const systemClock: Clock = { now: () => new Date() };
export const uuidIds: IdGenerator = { next: () => crypto.randomUUID() };

export function aiSinkFor(repo: Repository, ids: IdGenerator, clock: Clock): AiCallSink {
  return async (c) => { await repo.saveAiCall({ ...c, id: ids.next(), createdAt: clock.now().toISOString() }); };
}

export function configFrom(env: Env): Partial<SimulatorConfig> {
  const n = (k: string) => (env[k] !== undefined && env[k] !== '' ? Number(env[k]) : undefined);
  const c: Partial<SimulatorConfig> = {};
  if (n('DAILY_QUESTIONS') !== undefined) c.dailyQuestions = n('DAILY_QUESTIONS')!;
  if (env.CAP_TIME_ZONE) c.capTimeZone = env.CAP_TIME_ZONE;
  if (n('AI_TIMEOUT_MS') !== undefined) c.aiTimeoutMs = n('AI_TIMEOUT_MS')!;
  if (n('REPORT_TIMEOUT_MS') !== undefined) c.reportTimeoutMs = n('REPORT_TIMEOUT_MS')!;
  if (n('DAILY_COST_USD') !== undefined) c.dailyCostUsd = n('DAILY_COST_USD')!;
  return c;
}

/** Everything the Simulator needs except storage, built from env. */
export function buildStrategies(env: Env, repo: Repository, opts: { fetch?: FetchLike; ids?: IdGenerator; clock?: Clock } = {}) {
  const ids = opts.ids ?? uuidIds, clock = opts.clock ?? systemClock;
  // One background sink for every AI call log: the Simulator gets it too, so its drain() covers them all.
  const aiSink = backgroundSink(aiSinkFor(repo, ids, clock));
  // Fail over to other providers named in LLM_FALLBACKS when the primary is overloaded.
  const fallbacks = (env.LLM_FALLBACKS ?? '').split(',').map((n) => n.trim()).filter(Boolean)
    .map((name) => buildLlm({ ...env, LLM_PROVIDER: name, LLM_MODEL: undefined }, 'LLM', opts.fetch));
  const llm = loggedLlm(withFallback(buildLlm(env, 'LLM', opts.fetch), fallbacks), aiSink);
  const reportLlm = env.REPORT_PROVIDER || env.REPORT_MODEL ? loggedLlm(buildLlm(env, 'REPORT', opts.fetch), aiSink) : llm;
  const tts = buildTts(env, opts.fetch);
  const named = (prefix: string) => env[`${prefix}_PROVIDER`] || env[`${prefix}_MODEL`];
  // Evals: the transcript analyzer on the report model; the audio one on a model that can listen
  // (Gemini, or an audio model on OpenRouter named in EVAL_AUDIO_*).
  const audioLlm = named('EVAL_AUDIO') ? loggedLlm(buildLlm(env, 'EVAL_AUDIO', opts.fetch), aiSink)
    : ['gemini', 'mock'].includes(reportLlm.provider) ? reportLlm : null;
  const judgeLlm = named('JUDGE') ? loggedLlm(buildLlm(env, 'JUDGE', opts.fetch), aiSink) : reportLlm;
  const judge: JudgeStrategy = new LlmJudge(judgeLlm);
  return {
    build: buildInfo(env),
    evalAnalyzers: { transcript: new HybridAnalyzer(reportLlm), audio: audioLlm ? new HybridAnalyzer(audioLlm, { listens: true }) : undefined },
    judge,
    ids, clock, aiSink, roles: emailRoles(env),
    interviewer: buildInterviewer(env, llm),
    analyzer: buildAnalyzer(env, reportLlm),
    // The between-answer reading: rules by default, a decision model when one is named.
    decider: buildDecider(env, opts.fetch, { sink: aiSink, ids, clock }),
    // The short reply to an objection reads like the report, so it uses the report model.
    replier: new LlmReplier(reportLlm),
    stt: buildStt(env, opts.fetch),
    tts: tts && loggedTts(tts, aiSink),
    vocabulary: buildVocabulary(env, llm),
    extractor: buildExtractor(env, llm),
    // A pasted link to a posting is opened by the server itself.
    pageFetcher: new HttpPageFetcher(opts.fetch),
    config: configFrom(env),
  };
}
