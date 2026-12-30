import { deliverySignals } from './delivery.ts';
import { formatMs, measureTurn, normalizeForQuote, quoteAppearsIn, THRESHOLDS } from './measures.ts';
import { isStarType, turnType } from './question-plan.ts';
import { normalizeStar, starFromRules } from './star.ts';
import { answerIds, buildPacket } from './packet.ts';
import type { AnalyzerInput, AnalyzerStrategy, Attachment, ChatMessage, LlmStrategy, ReportDraft } from './ports.ts';
import { ANALYZER_PROMPT_VERSION, analyzerSystem, analyzerUser, parseJsonObject } from './prompts.ts';
import type { AnswerFeedback, Fix, Measures, Packet, Report, SkillResult, Star, Turn } from './types.ts';

/** A real excerpt of the answer: its longest sentence, trimmed to ~15 words. */
/** Where an answer stops: its last sentence's last words. Shown when an answer never reached a result. */
export function closingQuote(transcript: string): string {
  const last = transcript.split(/(?<=[.!?])\s+/).map((s) => s.trim()).filter(Boolean).at(-1) ?? transcript.trim();
  return last.split(/\s+/).slice(-15).join(' ');
}

export function representativeQuote(transcript: string): string {
  const sentences = transcript.split(/(?<=[.!?])\s+/).map((s) => s.trim()).filter(Boolean);
  const best = sentences.sort((a, b) => b.length - a.length)[0] ?? transcript.trim();
  const words = best.split(/\s+/);
  return words.slice(0, 15).join(' ').replace(/[,;:]$/, '');
}

const seconds = (ms: number) => `${Math.round(ms / 1000)} s`;
const longest = (m: Measures) => [...(m.pauses ?? [])].sort((a, b) => b.ms - a.ms)[0]!;

const lengthSaid = (m: Measures) => (m.wordCount != null
  ? `${m.wordCount} words${m.answerLengthMs != null ? ` (${formatMs(m.answerLengthMs)})` : ''}`
  : formatMs(m.answerLengthMs));
function lengthAllowed(m: Measures, side: 'min' | 'max'): string {
  const e = m.expectedLength;
  const words = side === 'min' ? e?.minWords : e?.maxWords;
  if (words != null) return `about ${words} words`;
  const ms = side === 'min' ? e?.minMs : e?.maxMs;
  return ms != null ? `about ${formatMs(ms)}` : formatMs(THRESHOLDS.minAnswerMs);
}
const tooLongScore = (m: Measures) => {
  const e = m.expectedLength;
  if (e?.maxWords && m.wordCount != null) return m.wordCount / e.maxWords;
  return e?.maxMs ? (m.answerLengthMs ?? 0) / e.maxMs : 1;
};

/**
 * A pause to think before answering is not a fault (idea 8), so its fix never
 * competes for the top: every other measured problem scores 1 or more when it
 * fires, and this one stays below that whatever the pause was.
 */
const SLOW_START_SCORE = 0.5;

/** Fixes that follow from the measured flags alone, worst first. */
export function ruleFixes(turns: Turn[], measures: Map<string, Measures>): Fix[] {
  const out: { score: number; fix: Fix }[] = [];
  turns.forEach((t, i) => {
    const m = measures.get(t.id)!;
    const label = `In answer ${i + 1}`;
    if (m.flags.fillers) out.push({ score: (m.fillerPerMinute ?? 0) / THRESHOLDS.fillersPerMinute, fix: { turnId: t.id, text: `${label} you used ${m.fillerCount} filler words (${m.fillerPerMinute}/min, ${m.fillers.slice(0, 3).map((f) => `"${f.phrase}"`).join(', ')}). Pause silently instead of filling the gap.` } });
    if (m.flags.tooLong) out.push({ score: tooLongScore(m), fix: { turnId: t.id, text: `${label} you said ${lengthSaid(m)}. This question needed no more than about ${lengthAllowed(m, 'max')}${isStarType(turnType(t)) ? ': situation in one sentence, then your actions and the result.' : '. Pick the two points that matter most, say them, then stop.'}` } });
    if (m.flags.tooShort) out.push({ score: 1.2, fix: { turnId: t.id, text: isStarType(turnType(t))
      ? `${label} you said only ${lengthSaid(m)}. This question needed at least ${lengthAllowed(m, 'min')}. Add a specific example: what the situation was, what you did, and how it turned out.`
      : `${label} you said only ${lengthSaid(m)}. This question needed at least ${lengthAllowed(m, 'min')}. Say a little more: one concrete detail, and your reason for it.` } });
    if (m.flags.slowStart) out.push({ score: SLOW_START_SCORE, fix: { turnId: t.id, text: `${label} you took ${formatMs(m.timeToStartMs)} to start. A few seconds to think is fine. If it is going to be longer, say so out loud: "Let me think for a moment", then begin.` } });
    if (m.flags.tooFast) out.push({ score: (m.wordsPerMinute ?? 0) / THRESHOLDS.fastWordsPerMinute, fix: { turnId: t.id, text: `${label} you spoke at ${m.wordsPerMinute} words per minute. Slow down to about 140 to 160, and take a breath between points.` } });
    if (m.flags.tooSlow) out.push({ score: THRESHOLDS.slowWordsPerMinute / (m.wordsPerMinute || 1), fix: { turnId: t.id, text: `${label} you spoke at ${m.wordsPerMinute} words per minute. Aim for about 140 to 160 so your energy comes through.` } });
    if (m.flags.longPause) out.push({ score: longest(m).ms / THRESHOLDS.longPauseMs, fix: { turnId: t.id, text: `${label} you stopped for ${seconds(longest(m).ms)} after "${longest(m).after}". Know your story's next step before you start, or say that you need a moment.` } });
    if (m.flags.repeats) out.push({ score: (m.repeats?.length ?? 0) / THRESHOLDS.repeats, fix: { turnId: t.id, text: `${label} you restarted ${m.repeats!.length} times (${m.repeats!.slice(0, 3).map((r) => `"${r} ${r}"`).join(', ')}). Pause, then say the sentence once.` } });
    if (m.flags.rambling) out.push({ score: 1.1, fix: { turnId: t.id, text: `${label} the answer circled without landing${m.rambling.quote ? ` ("${m.rambling.quote}")` : ''}. ${isStarType(turnType(t)) ? 'Finish with the result in one sentence, then stop.' : 'Finish with your main point in one sentence, then stop.'}` } });
  });
  out.sort((a, b) => b.score - a.score);
  const fixes = out.map((o) => o.fix);
  // Never fewer than three: fill with structure advice tied to the shortest answers.
  // Story advice is for behavioral answers; without any, the advice is about plain answers.
  const starring = turns.filter((t) => isStarType(turnType(t)));
  const byLength = [...(starring.length ? starring : turns)].sort((a, b) => (a.answer?.answerLengthMs ?? 0) - (b.answer?.answerLengthMs ?? 0));
  const generic = starring.length ? [
    (n: number) => `In answer ${n}, end with a measurable result: a number, a deadline met, or what changed because of you.`,
    (n: number) => `In answer ${n}, say "I" for your own actions instead of "we", so the interviewer can tell what you did.`,
    (n: number) => `In answer ${n}, open with one sentence of context, then go straight to the action you took.`,
  ] : [
    (n: number) => `In answer ${n}, lead with your main point, then give the reason for it.`,
    (n: number) => `In answer ${n}, add one concrete detail: a name, a number or an example.`,
    (n: number) => `In answer ${n}, end on one clear sentence that ties it to the role.`,
  ];
  let g = 0;
  while (fixes.length < 3 && turns.length > 0) {
    const t = byLength[g % byLength.length]!;
    fixes.push({ turnId: t.id, text: generic[g % generic.length]!(turns.indexOf(t) + 1) });
    g++;
  }
  return dedupe(fixes).slice(0, 3);
}

function dedupe(fixes: Fix[]): Fix[] {
  const seen = new Set<string>();
  return fixes.filter((f) => !seen.has(f.text) && (seen.add(f.text), true));
}

function measureAll(turns: Turn[]): Map<string, Measures> {
  return new Map(turns.map((t) => [t.id, measureTurn(t)]));
}

/** What a model puts in an optional text field: "null" and blanks count as nothing. */
const optionalText = (v: unknown) => (typeof v === 'string' && v.trim() && !/^(null|none|n\/a)\.?$/i.test(v.trim()) ? v.trim() : null);

/** Bounds on what the model may ask for: no question needs 400 words at least or allows 1500. */
const WORDS = { min: [20, 400], max: [60, 1500] } as const;

/**
 * The model's `expected_length`, in words, held within WORDS. Anything that is
 * not a positive number leaves that side unflagged.
 */
function expectedLength(v: unknown): Measures['expectedLength'] {
  const o = (v ?? {}) as Record<string, unknown>;
  const words = (s: unknown, [lo, hi]: readonly [number, number]) =>
    (typeof s === 'number' && Number.isFinite(s) && s > 0 ? Math.min(hi, Math.max(lo, Math.round(s))) : null);
  const minWords = words(o.min_words, WORDS.min);
  let maxWords = words(o.max_words, WORDS.max);
  if (maxWords !== null && minWords !== null && maxWords <= minWords) maxWords = null;
  return minWords === null && maxWords === null ? null : { minMs: null, maxMs: null, minWords, maxWords };
}

/** No-AI analyzer: measures, honest notes built from them, rule-based fixes. */
export class RuleAnalyzer implements AnalyzerStrategy {
  readonly id = 'rules';
  readonly promptVersion = 'rules-v1';

  async analyze({ turns }: AnalyzerInput): Promise<ReportDraft> {
    const measures = measureAll(turns);
    const answers: AnswerFeedback[] = turns.map((t) => {
      const m = measures.get(t.id)!;
      const words = t.answer!.transcript.split(/\s+/).filter(Boolean).length;
      const issues = Object.entries(m.flags).filter(([, v]) => v).map(([k]) => k);
      const note = issues.length === 0
        ? `A ${words}-word answer with no delivery flags.${isStarType(turnType(t)) ? ' Check that it names your own actions and a concrete result.' : ''}`
        : `A ${words}-word answer flagged for ${issues.join(', ').replace('tooShort', 'being short').replace('tooLong', 'running long').replace('slowStart', 'a slow start').replace('tooFast', 'fast speech').replace('tooSlow', 'slow speech').replace('longPause', 'a long pause').replace('repeats', 'repeated words')}.`;
      return {
        turnId: t.id, note, quotes: [representativeQuote(t.answer!.transcript)], measures: m,
        star: isStarType(turnType(t)) ? starFromRules(t.answer!.transcript) : null,
        signals: deliverySignals(m, t.answer!.prosody),
        pitchRangeST: t.answer!.prosody?.pitchRange ?? null,
      };
    });
    return { answers, fixes: ruleFixes(turns, measures), promptVersion: this.promptVersion, model: null };
  }
}

/**
 * What came of each skill in the posting. The model's word is checked: a quote
 * must be in the answer it names, and "asked" needs a question that aimed at
 * it. A skill the model said nothing usable about is left out, because a guess
 * would either flatter or blame. Nothing here can fail the report.
 */
function skillResults(raw: unknown, packet: Packet, byId: Map<string, Turn>): SkillResult[] | undefined {
  if (!packet.skills?.length || !Array.isArray(raw)) return undefined;
  const replies = raw.filter((r): r is Record<string, unknown> => !!r && typeof r === 'object');
  const out: SkillResult[] = [];
  for (const { id, name, askedIn } of packet.skills) {
    const r = replies.find((x) => x.id === id);
    const status = typeof r?.status === 'string' ? r.status.trim().toLowerCase() : '';
    const turn = byId.get(String(r?.answer ?? ''));
    if (status === 'shown' && turn) {
      const quote = optionalText(r?.quote);
      out.push({ name, status: 'shown', turnId: turn.id, quote: quote && quoteAppearsIn(quote, turn.answer!.transcript) ? quote : null });
    } else if (askedIn.length === 0 || status === 'not_asked') out.push({ name, status: 'not_asked' });
    else if (status === 'asked') out.push({ name, status: 'asked', turnId: byId.get(askedIn[0]!)?.id ?? null });
  }
  return out.length ? out : undefined;
}

interface LlmAnswer { id: string; note: string; good: string | null; improve: string | null; say: string | null; quote: string; quality: number | null; expectedLength: Measures['expectedLength']; rambling: boolean; ramblingQuote: string | null; ramblingReason: string | null; delivery: string | null; star: Star | null }

const LAST_TIME_RESULTS = ['yes', 'partly', 'not_yet', 'no_chance'] as const;

/**
 * The "did you fix that?" reply (idea 1), taken only when it is whole: a known
 * result, a note, and — unless there was no chance to show it — a quote that
 * really is word for word in one of this interview's transcripts. Anything else
 * drops the card; it never blocks the report. The simulator attaches the fix
 * text it asked about.
 */
function parseLastTime(raw: unknown, turns: Turn[]): NonNullable<ReportDraft['lastTime']> | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const result = String(r.result ?? '');
  if (!LAST_TIME_RESULTS.includes(result as (typeof LAST_TIME_RESULTS)[number])) return null;
  const note = String(r.note ?? '').trim();
  if (!note) return null;
  const q = typeof r.quote === 'string' ? r.quote.trim() : '';
  const quote = q && turns.some((t) => quoteAppearsIn(q, t.answer!.transcript)) ? q : null;
  if (result !== 'no_chance' && !quote) return null;
  return { result: result as (typeof LAST_TIME_RESULTS)[number], note, quote };
}

/**
 * Rules for everything measurable, the LLM only for judgement (notes,
 * rambling, fixes). The LLM reads the interview as one JSON packet; when it
 * listens, each answer's recording is attached too and it also comments on
 * delivery. Every quote is checked against the transcript; one repair round,
 * then anything still invalid is replaced by rule output.
 */
export class HybridAnalyzer implements AnalyzerStrategy {
  readonly id: string;
  readonly promptVersion = ANALYZER_PROMPT_VERSION;
  readonly listens: boolean;
  constructor(private readonly llm: LlmStrategy, opts: { listens?: boolean } = {}) {
    this.listens = !!opts.listens;
    this.id = `${this.listens ? 'audio' : 'hybrid'}:${llm.provider}/${llm.model}`;
  }

  async analyze(input: AnalyzerInput): Promise<ReportDraft> {
    const { turns, interview } = input;
    const measures = measureAll(turns);
    const ids = answerIds(turns);
    const byId = new Map(turns.map((t, i) => [ids[i]!, t]));
    const attachments: Attachment[] = [];
    if (this.listens) {
      turns.forEach((t, i) => {
        const a = input.audio?.get(t.id);
        if (a) attachments.push({ label: `Recording of ${ids[i]}`, mime: a.mime, bytes: a.bytes });
      });
    }
    // Typed answers have no recording: the analyzer judges them from the transcript
    // alone rather than failing the whole report or inventing delivery comments.
    const listens = this.listens && attachments.length > 0;
    const audioIds = new Set(this.listens ? turns.filter((t) => input.audio?.has(t.id)).map((t) => t.id) : []);
    const packet = buildPacket(interview, turns, audioIds, !!input.partial, input.lastTime ?? null);
    const step = input.step ?? 'report';

    const messages: ChatMessage[] = [{ role: 'user', content: analyzerUser(packet, listens), ...(attachments.length ? { attachments } : {}) }];
    let cost: number | null = 0;
    const ask = async (onDelta?: (t: string) => void) => {
      const r = await this.ask(messages, turns.length, packet.skills?.length ?? 0, interview.id, step, !!input.partial, input.signal, onDelta, !!input.lastTime, listens);
      cost = cost === null || r.costUsd === null ? null : cost + r.costUsd;
      return r;
    };
    // Stream the first reply's tokens when the caller asked and the model can (idea 24); the repair is quiet.
    let parsed = await ask(input.onToken);
    let problems = this.validate(parsed, byId);
    if (problems.length > 0) {
      messages.push({ role: 'assistant', content: JSON.stringify(parsed.raw) }, { role: 'user', content: `Fix these problems and reply with the full corrected JSON:\n- ${problems.join('\n- ')}` });
      parsed = await ask();
      problems = this.validate(parsed, byId);
    }

    const llmAnswers = new Map(parsed.answers.map((a) => [a.id, a]));
    const quality: Record<string, number> = {};
    const answers: AnswerFeedback[] = turns.map((t, i) => {
      const a = llmAnswers.get(ids[i]!);
      const transcript = t.answer!.transcript;
      const rambQuote = a?.ramblingQuote && quoteAppearsIn(a.ramblingQuote, transcript) ? a.ramblingQuote : null;
      const m = measureTurn(t, {
        flagged: !!a?.rambling, quote: rambQuote ?? (a?.rambling ? closingQuote(transcript) : null), reason: a?.ramblingReason ?? null,
      }, a?.expectedLength);
      if (a?.quality) quality[t.id] = a.quality;
      const quote = a && quoteAppearsIn(a.quote, transcript) ? a.quote : representativeQuote(transcript);
      return {
        turnId: t.id, note: a?.note || 'No note could be written for this answer.',
        score: a?.quality ? Math.round(a.quality) : null, good: a?.good ?? null, improve: a?.improve ?? null, say: a?.say ?? null, quotes: [quote], measures: m,
        star: isStarType(turnType(t)) ? a?.star ?? starFromRules(transcript) : null,
        signals: deliverySignals(m, t.answer!.prosody),
        pitchRangeST: t.answer!.prosody?.pitchRange ?? null,
        ...(listens && audioIds.has(t.id) ? { delivery: a?.delivery || null } : {}),
      };
    });

    const llmFixes = parsed.fixes.filter((f) => byId.has(f.id)).map((f) => ({
      turnId: byId.get(f.id)!.id, text: f.fix,
      // "Point at your own good answer" (idea 18): the model answer id becomes
      // a turn id, or nothing when it names an answer that does not exist.
      model: f.model && byId.has(f.model) ? byId.get(f.model)!.id : null,
    }));
    const fixes = dedupe([...llmFixes, ...ruleFixes(turns, new Map(answers.map((a) => [a.turnId, a.measures])))]).slice(0, 3);
    const sampleTurn = parsed.sample ? byId.get(parsed.sample.id) : undefined;
    const skills = skillResults(parsed.raw.skills, packet, byId);
    return {
      answers, fixes, quality, ...(skills ? { skills } : {}),
      verdict: parsed.verdict || null,
      sample: sampleTurn ? { turnId: sampleTurn.id, text: parsed.sample!.answer } : null,
      // Only asked for when the caller passed a previous fix (idea 1).
      ...(input.lastTime ? { lastTime: parseLastTime(parsed.raw.last_time, turns) } : {}),
      promptVersion: this.promptVersion, model: `${this.llm.provider}/${this.llm.model}`,
      packet, costUsd: cost,
    };
  }

  private async ask(messages: ChatMessage[], count: number, skills: number, interviewId: string, step: NonNullable<AnalyzerInput['step']>, partial: boolean, signal?: AbortSignal, onDelta?: (t: string) => void, lastTime = false, listens = this.listens) {
    const req = {
      system: analyzerSystem(listens, skills > 0, partial, lastTime), messages, json: true, maxTokens: (this.listens ? 3000 : 2200) + 350 * count + 80 * skills + (lastTime ? 150 : 0), temperature: 0.2, signal,
      meta: { step, interviewId, promptVersion: this.promptVersion },
    };
    const res = onDelta && this.llm.completeStream
      ? await this.llm.completeStream(req, onDelta)
      : await this.llm.complete(req);
    let raw: Record<string, unknown>;
    try { raw = parseJsonObject(res.text); } catch { raw = {}; }
    const answers: LlmAnswer[] = (Array.isArray(raw.answers) ? raw.answers : []).map((a: Record<string, unknown>) => ({
      id: String(a.id ?? ''), note: String(a.note ?? '').trim(), quote: String(a.quote ?? ''),
      good: optionalText(a.good), improve: optionalText(a.improve), say: optionalText(a.say),
      quality: typeof a.quality === 'number' && a.quality >= 1 && a.quality <= 5 ? a.quality : null,
      expectedLength: expectedLength(a.expected_length),
      rambling: a.rambling === true, ramblingQuote: typeof a.rambling_quote === 'string' ? a.rambling_quote : null,
      ramblingReason: typeof a.rambling_reason === 'string' ? a.rambling_reason : null,
      delivery: optionalText(a.delivery),
      star: normalizeStar(a.star),
    }));
    const fixes = (Array.isArray(raw.fixes) ? raw.fixes : []).map((f: Record<string, unknown>) => ({ id: String(f.id ?? ''), fix: String(f.fix ?? '').trim(), model: typeof f.model === 'string' ? f.model.trim() : null })).filter((f) => f.fix);
    const verdict = typeof raw.verdict === 'string' ? raw.verdict.trim() : '';
    const s = raw.sample as Record<string, unknown> | null | undefined;
    const sample = s && typeof s.answer === 'string' && s.answer.trim() ? { id: String(s.id ?? ''), answer: s.answer.trim() } : null;
    return { raw, answers, fixes, verdict, sample, costUsd: res.costUsd ?? null };
  }

  private validate(p: { answers: LlmAnswer[]; fixes: { id: string; fix: string }[]; verdict: string }, byId: Map<string, Turn>): string[] {
    const problems: string[] = [];
    for (const [id, t] of byId) {
      const a = p.answers.find((x) => x.id === id);
      if (!a) { problems.push(`missing entry for ${id}`); continue; }
      if (!a.note) problems.push(`${id} has no note`);
      if (!quoteAppearsIn(a.quote, t.answer!.transcript)) problems.push(`${id} quote "${a.quote}" is not word for word from its transcript`);
    }
    if (!p.verdict) problems.push('there is no verdict');
    // Extra fixes are simply cut: they come most important first, and asking again lets the model drop a better one.
    if (p.fixes.length < 3) problems.push(`there must be 3 fixes, got ${p.fixes.length}`);
    for (const f of p.fixes.slice(0, 3)) if (!byId.has(f.id)) problems.push(`fix refers to unknown answer "${f.id}"`);
    return problems;
  }
}

export { normalizeForQuote };
