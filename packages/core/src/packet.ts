// The interview as one tagged, versioned JSON document: what analyzers read
// and what an eval run keeps. Everything measured goes in, so a change to the
// code that measures more shows up in every rerun.
import { measureTurn } from './measures.ts';
import { isThemedType, planInterview, turnType } from './question-plan.ts';
import type { Interview, InterviewFormat, Packet, PacketAnswer, PacketSkill, Turn } from './types.ts';

export const PACKET_VERSION = 'packet-v5';

/** Packet ids: A1, A2… in answer order. */
export const answerIds = (turns: Turn[]) => turns.map((_, i) => `A${i + 1}`);

/** Each skill of the posting, with the answers to the main question planned for it and its follow-ups. */
function packetSkills(i: Partial<Pick<Interview, 'id' | 'mix' | 'format' | 'competencies' | 'level'>> & Pick<Interview, 'questions'>, turns: Turn[], ids: string[]): PacketSkill[] {
  if (!i.competencies?.length) return [];
  const { mains } = planInterview({ id: i.id ?? '', mix: i.mix, format: i.format ?? 'standard', competencies: i.competencies, level: i.level ?? null }, i.questions);
  return i.competencies.map((name, n) => ({
    id: `S${n + 1}`, name,
    askedIn: ids.filter((_, t) => turns[t]!.kind !== 'closing' && mains[turns[t]!.mainIndex]?.competency === name),
  }));
}

/**
 * `turns`: answered turns, in order. `withAudio`: turn ids whose recording is
 * attached. `partial`: a mid-interview check-in, which reads the answers so far
 * and is never stored, so it needs no packet version of its own.
 */
export function buildPacket(interview: Pick<Interview, 'targetRole' | 'mode' | 'questions'> & { format?: InterviewFormat } & Partial<Pick<Interview, 'id' | 'mix' | 'competencies' | 'level'>>, turns: Turn[], withAudio: Set<string> = new Set(), partial = false, lastTime: { fix: string } | null = null): Packet {
  const ids = answerIds(turns);
  const skills = packetSkills(interview, turns, ids);
  return {
    version: PACKET_VERSION,
    targetRole: interview.targetRole?.trim() || null,
    mode: interview.mode,
    ...(interview.format === 'one_way' ? { format: interview.format } : {}),
    // Only when it was said: an absent level means "not told", judged as early career.
    ...(interview.level ? { level: interview.level } : {}),
    questions: interview.questions,
    ...(partial ? { partial: true as const } : {}),
    ...(skills.length ? { skills } : {}),
    ...(lastTime ? { lastTime } : {}),
    answers: turns.map((t, i): PacketAnswer => {
      const a = t.answer!;
      const m = measureTurn(t);
      const questionType = turnType(t);
      return {
        id: ids[i]!, turnId: t.id, kind: t.kind, mainQuestion: t.mainIndex + 1, questionType,
        ...(isThemedType(questionType) ? { theme: t.theme ?? 'other' } : {}),
        question: t.prompt, transcript: a.transcript,
        timedOut: a.timedOut,
        timing: { timeToStartMs: a.timeToStartMs, answerLengthMs: a.answerLengthMs, durationMs: a.durationMs },
        ...(a.lostAudio?.length ? { lostAudio: a.lostAudio } : {}),
        measured: {
          fillerCount: m.fillerCount, fillersPerMinute: m.fillerPerMinute, fillers: m.fillers.map((f) => f.phrase),
          wordsPerMinute: m.wordsPerMinute ?? null, pauses: m.pauses ?? [], repeats: m.repeats ?? [],
          flags: Object.entries(m.flags).filter(([k, v]) => v && k !== 'rambling').map(([k]) => k),
        },
        prosody: a.prosody ?? null,
        audio: withAudio.has(t.id),
      };
    }),
  };
}
