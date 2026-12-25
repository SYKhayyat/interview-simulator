// One answer in the report: its feedback, its measures, its recording and its
// transcript.
import { useRef, useState } from 'preact/hooks';
import type { AnswerFeedback } from '@isim/core';
import { lostMs } from '@isim/core/lost-audio';
import type { TalkBackResult, Turn } from '../../api.ts';
import { Link } from '../../components.tsx';
import { AnswerAgain } from '../../interview/drill.tsx';
import { momentOf, watchPath } from '../../lib/playback.ts';
import { PitchAndSpeed } from '../prosody.tsx';
import { Evidence } from './evidence.tsx';
import { Flags, MeasureTiles } from './measures.tsx';
import { FlagCount } from './flag-count.tsx';
import { Grade, Signal, StarRow } from './parts.tsx';
import { TranscriptPlayer } from './transcript-player.tsx';
import { ObjectionForm, Replies, SelfBadge, selfScoreOf } from './talk-back.tsx';

/** Present only for the report's owner: their own score, an objection to the note, and the replies. */
export interface AnswerTalkBack {
  reportId: string;
  feedback: Parameters<typeof selfScoreOf>[0];
  onSaved: (r: TalkBackResult) => void;
}

/**
 * One answer, with its evidence in front of it: the claim, the words it comes
 * from and the number behind it, then what to change and how it could sound.
 * The recording and the marked transcript sit in the open (idea 12); the rest
 * waits behind a disclosure, so an open card stays short on a phone.
 */
export function AnswerCard(props: { interviewId: string; /** Where its recording plays from; null without one. */ audioUrl: string | null; /** The quotes were checked already, against a transcript this page does not have. */ trustQuotes?: boolean; turn: Turn; fb?: AnswerFeedback; label: string; keepsFillers: boolean; open: boolean; again?: boolean; talkBack?: AnswerTalkBack; /** The wording already shows under a fix on this page. */ sayAbove?: boolean }) {
  const { turn, fb } = props;
  const a = turn.answer!;
  const m = fb?.measures;
  const audio = useRef<HTMLAudioElement>(null);
  // The recording is fetched and converted only for a card that has been opened.
  const [seen, setSeen] = useState(props.open);
  /** Jumps the recording to a measured moment: the filler words and the tiles both point here. */
  const seek = (ms: number) => {
    const el = audio.current;
    if (!el) return;
    el.currentTime = Math.max(0, ms / 1000);
    void el.play().catch(() => { /* a browser that refuses still moved the playhead */ });
  };
  const lost = lostMs(a.lostAudio);
  const url = a.audioKey ? props.audioUrl : null;
  const hasWords = a.transcript.trim() !== '';
  return (
    <details class="card answer" id={`a-${turn.id}`} open={props.open} onToggle={(e) => {
      if (e.currentTarget.open) setSeen(true);
      // Closing the card must not leave the recording playing unseen.
      else audio.current?.pause();
    }}>
      <summary>
        <span class="answer-label">{props.label}</span>
        <span class="answer-q">{turn.prompt}</span>
        {fb?.score != null && <Grade score={fb.score} />}
        {m && <FlagCount m={m} />}
        {fb && props.talkBack && <SelfBadge mine={selfScoreOf(props.talkBack.feedback, turn.id)} ours={fb.score ?? null} />}
      </summary>
      {fb?.note && <p class="answer-note">{fb.note}</p>}
      {fb && props.talkBack && (
        <ObjectionForm id={props.interviewId} target={{ kind: 'note', reportId: props.talkBack.reportId, turnId: turn.id }}
          turnId={turn.id} feedback={props.talkBack.feedback} onSaved={props.talkBack.onSaved} />
      )}
      {props.talkBack && <Replies feedback={props.talkBack.feedback} turnId={turn.id} />}
      {fb && <Evidence m={fb.measures} quotes={fb.quotes} transcript={a.transcript} keepsFillers={props.keepsFillers} trusted={props.trustQuotes}
        after={(q) => {
          const ms = props.again && a.audioKey ? momentOf(q, a.words) : null;
          return ms !== null && <Link to={watchPath(props.interviewId, turn.id, ms)} class="small">Hear this moment</Link>;
        }} />}
      {props.again && turn.kind !== 'closing' && <p class="answer-again-row"><AnswerAgain interviewId={props.interviewId} turnId={turn.id} small /></p>}
      {m && <Flags m={m} />}
      {fb?.star && <StarRow star={fb.star} label="Answer structure" />}
      {!a.audioKey && <p class="small muted">Typed answer, no delivery measures.</p>}
      {a.timedOut && <p class="small muted">This answer reached the time limit and was sent automatically.</p>}
      {lost >= 1000 && <p class="small muted">About {Math.round(lost / 1000)} seconds of this recording were lost: the microphone sent no sound at all. Gaps in the transcript there are not yours, and they are not counted against you.</p>}
      {fb?.improve && <div class="tip tip-improve"><h3>What to change</h3><p>{fb.improve}</p></div>}
      {fb?.say && !props.sayAbove && (
        <div class="tip tip-say"><h3>Try saying it like this</h3><p>“{fb.say}”</p>
          {fb.say.includes('[') && <p class="small muted">Put your own details where you see [brackets].</p>}</div>
      )}
      {/* The recording and the marked transcript in the open (idea 12): a Play
          button, the words as they were said, and a timeline strip. Answers
          without a recording keep their filler marks; answers without word
          timings keep a plain transcript. The words are there while the card is
          closed, so a printed report has them; only the recording waits. */}
      {(url || (m && hasWords)) && (
        <TranscriptPlayer
          transcript={a.transcript}
          url={seen ? url : null}
          words={a.words}
          m={m}
          quotes={fb?.quotes ?? []}
          audio={audio}
        />
      )}
      {!m && hasWords && (
        <div class="transcript-details">
          <h3>Transcript</h3>
          <p class="transcript">{a.transcript}</p>
        </div>
      )}
      <details class="answer-more">
        <summary>{fb ? 'What went well, and every number' : 'More'}</summary>
        {fb?.good && <div class="tip tip-good"><h3>What went well</h3><p>{fb.good}</p></div>}
        {fb?.signals && fb.signals.length > 0 && <div class="signals">{fb.signals.map((s) => <Signal key={s.kind} s={s} />)}</div>}
        {m && <MeasureTiles m={m} keepsFillers={props.keepsFillers} onSeek={a.audioKey ? seek : undefined} />}
        {url && a.words.length > 0 && seen && <PitchAndSpeed url={url} words={a.words} audio={audio} />}
        {turn.reply && (
          <div class="transcript-details">
            <h3>The interviewer's answer</h3>
            <p class="transcript">{turn.reply}</p>
          </div>
        )}
      </details>
    </details>
  );
}
