// The interview as one tagged, versioned JSON document: what analyzers read
// and what an eval run keeps. Everything measured goes in, so a change to the
// code that measures more shows up in every rerun.
import { measureTurn } from './measures.ts';
import { isThemedType, turnType } from './question-plan.ts';
import type { Interview, InterviewFormat, Packet, PacketAnswer, Turn } from './types.ts';

export const PACKET_VERSION = 'packet-v3';

/** Packet ids: A1, A2… in answer order. */
export const answerIds = (turns: Turn[]) => turns.map((_, i) => `A${i + 1}`);

/** `turns`: answered turns, in order. `withAudio`: turn ids whose recording is attached. */
export function buildPacket(interview: Pick<Interview, 'targetRole' | 'mode' | 'questions'> & { format?: InterviewFormat }, turns: Turn[], withAudio: Set<string> = new Set()): Packet {
  const ids = answerIds(turns);
  return {
    version: PACKET_VERSION,
    targetRole: interview.targetRole?.trim() || null,
    mode: interview.mode,
    ...(interview.format === 'one_way' ? { format: interview.format } : {}),
    questions: interview.questions,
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
