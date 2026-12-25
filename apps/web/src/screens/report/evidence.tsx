// The proof behind a claim: the words the candidate really said, and the
// numbers the app measured from the recording.
import type { ComponentChildren } from 'preact';
import type { Measures } from '@isim/core';
import { quoteAppearsIn } from '@isim/core';
import { duration, seconds } from '../../lib/format.ts';

export type EvidenceNumber = { label: string; value: string; sub?: string; flagged?: boolean };

/**
 * The headline numbers for one answer, in the order a coach would use them.
 * Everything a report from before these were measured does not have is left
 * out rather than shown as a dash.
 */
export function evidenceNumbers(m: Measures, keepsFillers: boolean): EvidenceNumber[] {
  const out: EvidenceNumber[] = [];
  if (m.answerLengthMs != null) out.push({
    label: 'Answer length',
    value: duration(m.answerLengthMs),
    ...(m.wordCount != null ? { sub: `${m.wordCount} words` } : {}),
    flagged: m.flags.tooShort || m.flags.tooLong,
  });
  else if (m.wordCount != null) out.push({ label: 'Answer length', value: `${m.wordCount} words`, flagged: m.flags.tooShort || m.flags.tooLong });
  if (m.timeToStartMs != null) out.push({ label: 'Time to start', value: seconds(m.timeToStartMs), flagged: m.flags.slowStart });
  if (keepsFillers && m.fillerCount > 0) {
    out.push({
      label: 'Filler words',
      value: String(m.fillerCount),
      ...(m.fillerPerMinute != null ? { sub: `${m.fillerPerMinute.toFixed(1)} per min` } : {}),
      flagged: m.flags.fillers,
    });
  }
  if (m.wordsPerMinute != null) out.push({ label: 'Pace', value: `${m.wordsPerMinute} wpm`, flagged: !!m.flags.tooFast || !!m.flags.tooSlow });
  const pause = (m.pauses ?? []).reduce<{ ms: number; after: string } | null>((a, b) => (!a || b.ms > a.ms ? b : a), null);
  if (pause) out.push({ label: 'Longest pause', value: `${Math.round(pause.ms / 1000)} s`, ...(pause.after ? { sub: `after “${pause.after}”` } : {}), flagged: !!m.flags.longPause });
  if (m.repeats?.length) out.push({ label: 'Repeats', value: String(m.repeats.length), flagged: !!m.flags.repeats });
  return out;
}

/**
 * The quotes that really are word for word in the transcript. A report written
 * before quotes were checked can hold one that is not, and that one is dropped
 * rather than shown as the candidate's words.
 */
export function verifiedQuotes(quotes: string[], transcript: string): string[] {
  return quotes.filter((q) => quoteAppearsIn(q, transcript));
}

/**
 * A claim's evidence: the quote and the numbers beside it. With no quote left
 * the numbers stand alone; no empty box stands in for a missing one, and a
 * report from before a number was measured has one fewer number.
 */
export function Evidence(props: { m?: Measures; quotes: string[]; transcript: string; keepsFillers: boolean;
  /** Checked already (a shared link's are, on the server); keep them all. */
  trusted?: boolean;
  /** What follows a quote: the link that plays it, when its moment is known. */
  after?: (quote: string) => ComponentChildren }) {
  const numbers = props.m ? evidenceNumbers(props.m, props.keepsFillers) : [];
  const quotes = props.trusted ? props.quotes : verifiedQuotes(props.quotes, props.transcript);
  if (quotes.length === 0 && numbers.length === 0) return null;
  return (
    <div class="evidence">
      {quotes.map((q, n) => (
        <blockquote class="evidence-quote" key={n}>“{q}{/[.!?…]$/.test(q.trim()) ? '' : '…'}” {props.after?.(q)}</blockquote>
      ))}
      {numbers.length > 0 && (
        <ul class="evidence-numbers" aria-label="Measured numbers">
          {numbers.map((n) => (
            <li key={n.label} class={n.flagged ? 'ev ev-flagged' : 'ev'}>
              <span class="ev-label">{n.label}</span>
              <b class="ev-value">{n.value}</b>
              {n.sub && <span class="ev-sub">{n.sub}</span>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
