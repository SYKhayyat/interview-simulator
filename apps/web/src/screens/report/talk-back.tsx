// Talking back to the feedback (§4.2, §4.14). The user's own score sits beside
// ours, a fix or a note can be answered with "I disagree" or "What do you
// mean?", and the reply they get is shown under it. Nothing here changes a
// score: a self-rating and an objection are saved as grades of their own.
import { useState } from 'preact/hooks';
import type { Grade } from '@isim/core';
import { api, ApiError, type InterviewView, type TalkBackResult } from '../../api.ts';
import { Spinner } from '../../components.tsx';

/** One point of the report a user can answer back to. */
export type TalkTarget = { kind: 'fix'; reportId: string; index: number } | { kind: 'note'; reportId: string; turnId: string };

export const targetKey = (t: TalkTarget): string => (t.kind === 'fix' ? `fix:${t.index}` : `note:${t.turnId}`);
const sameTarget = (g: Grade['target'], t: TalkTarget): boolean =>
  (t.kind === 'fix' && g.kind === 'fix' && g.index === t.index)
  || (t.kind === 'note' && g.kind === 'note' && g.turnId === t.turnId);

/** The user's own score for one answer, or null when they have not given one. */
export function selfScoreOf(feedback: Grade[], turnId: string): number | null {
  const g = feedback.find((x) => x.source === 'user' && x.metric === 'self_score' && x.target.kind === 'turn' && x.target.turnId === turnId);
  return g?.score ?? null;
}

/** What they said about one fix or note, if anything. */
export function objectionOf(feedback: Grade[], t: TalkTarget): Grade | null {
  return feedback.find((x) => x.source === 'user' && x.metric === 'disagreement' && sameTarget(x.target, t)) ?? null;
}

/** The coach's replies under one answer, oldest first. */
export function repliesUnder(feedback: Grade[], turnId: string): Grade[] {
  return feedback.filter((x) => x.metric === 'reply' && x.target.kind === 'turn' && x.target.turnId === turnId);
}

/** The view after an objection: their grade and the reply, with nothing else touched. */
export function withChangedFeedback(v: InterviewView, r: TalkBackResult): InterviewView {
  const gone = r.grade.id;
  const kept = v.feedback.filter((g) => g.id !== gone);
  return { ...v, feedback: [...kept, r.grade, ...(r.reply ? [r.reply] : [])] };
}

/** Their score beside ours, in the same words the rest of the report uses. */
export function SelfBadge(props: { mine: number | null; ours: number | null }) {
  if (props.mine == null) return null;
  const same = props.ours != null && props.mine === props.ours;
  return (
    <span class={`self-badge ${same ? 'self-agree' : ''}`} title="Your own score for this answer">
      You gave yourself {props.mine} / 5{props.ours != null && !same ? ` · we gave ${props.ours} / 5` : same ? ' · the same as we did' : ''}
    </span>
  );
}

/**
 * The small version of the self-rating, for a repeat of one question: a line
 * beside the wait for its report, gone once our score is there to colour theirs.
 */
export function QuickSelfRating(props: { id: string; turnId: string; mine: number | null; onSaved: (g: Grade) => void }) {
  const [error, setError] = useState<string | null>(null);
  const rate = async (score: number) => {
    setError(null);
    try {
      props.onSaved((await api.selfRate(props.id, props.turnId, score)).grade);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Your score was not saved. Please try again.');
    }
  };
  return (
    <div class="quick-rating small muted">
      <span>While you wait, if you like: how was that one, out of 5?</span>
      <span class="quick-rating-picks" role="radiogroup" aria-label="Your score for this answer, optional">
        {[1, 2, 3, 4, 5].map((n) => (
          <button key={n} role="radio" aria-checked={props.mine === n} class={`btn btn-sm btn-quiet ${props.mine === n ? 'quick-on' : ''}`}
            onClick={() => void rate(n)}>{n}</button>
        ))}
      </span>
      {error && <span class="error-text" role="alert">{error}</span>}
    </div>
  );
}

/**
 * The two buttons and, once sent, the objection with the coach's reply. A
 * failure keeps what they typed and says so; a saved objection with no reply is
 * still saved (that is the server's contract, not an error here).
 */
export function ObjectionForm(props: {
  id: string; target: TalkTarget; turnId: string; feedback: Grade[]; onSaved: (r: TalkBackResult) => void;
}) {
  const [open, setOpen] = useState<null | 'disagree' | 'clarify'>(null);
  const [comment, setComment] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [why, setWhy] = useState<TalkBackResult['replyFailed']>(null);
  const filed = objectionOf(props.feedback, props.target);
  const answered = repliesUnder(props.feedback, props.turnId).length > 0;

  const send = async (kind: 'disagree' | 'clarify', said = comment) => {
    setBusy(true);
    setError(null);
    try {
      const r = await api.talkBack(props.id, { target: props.target, kind, comment: said.trim() || undefined });
      props.onSaved(r);
      setWhy(r.replyFailed);
      setComment('');
      setOpen(null);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Could not send that. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div class="talk-back">
      {!filed && !open && (
        <div class="talk-back-buttons">
          <button class="btn btn-sm btn-quiet" onClick={() => setOpen('disagree')}>I disagree</button>
          <button class="btn btn-sm btn-quiet" onClick={() => setOpen('clarify')}>What do you mean?</button>
        </div>
      )}
      {open && (
        <div class="talk-back-form">
          <p class="small muted">
            {open === 'disagree'
              ? 'Say why, if you like. This does not change your report or your score.'
              : 'Ask about this point, if you like. The answer is short and quotes your own words.'}
          </p>
          <textarea rows={2} maxLength={1000} placeholder="Optional: in your own words" value={comment}
            aria-label="Optional comment" onInput={(e) => setComment((e.target as HTMLTextAreaElement).value)} />
          <div class="actions">
            <button class="btn btn-primary btn-sm" disabled={busy} onClick={() => void send(open)}>
              {busy ? <><Spinner /> Sending…</> : open === 'disagree' ? 'Send' : 'Ask'}
            </button>
            <button class="btn btn-sm" disabled={busy} onClick={() => { setOpen(null); setError(null); }}>Cancel</button>
          </div>
        </div>
      )}
      {filed && (
        <p class="small muted talk-back-filed">
          You said: “{filed.label === 'clarify' ? 'what do you mean?' : 'I disagree'}”{filed.comment ? ` — ${filed.comment}` : ''}.{' '}
          {answered && <a href={`#a-${props.turnId}`}>Our answer is under your answer.</a>}
        </p>
      )}
      {why && (
        <p class="small muted talk-back-why">
          {noReplyReason(why)}{' '}
          {why === 'model' && filed && (
            <button class="btn btn-sm" disabled={busy}
              onClick={() => void send(filed.label === 'clarify' ? 'clarify' : 'disagree', filed.comment ?? '')}>
              {busy ? <><Spinner /> Asking…</> : 'Try again'}
            </button>
          )}
        </p>
      )}
      {error && <p class="error-text small" role="alert">{error}</p>}
    </div>
  );
}

/** Said plainly when the coach's answer did not come, because the point itself was saved. */
function noReplyReason(code: 'cap' | 'budget' | 'model' | null): string | null {
  switch (code) {
    case 'cap': return 'Your note is saved. This report has had all the answers to points it can get.';
    case 'budget': return 'Your note is saved. You have reached today\'s AI limit, so no answer came with it.';
    case 'model': return 'Your note is saved. The coach could not answer just now.';
    default: return null;
  }
}

/** The replies to one answer, oldest first: the one place they are shown. */
export function Replies(props: { feedback: Grade[]; turnId: string }) {
  const list = repliesUnder(props.feedback, props.turnId);
  if (list.length === 0) return null;
  return (
    <div class="talk-back-replies">
      <h3>Back and forth</h3>
      {list.map((r) => (
        <div class="talk-back-reply" key={r.id}>
          <p>{r.comment}</p>
          {r.label && <p class="small muted">Your words: “{r.label}”</p>}
        </div>
      ))}
    </div>
  );
}
