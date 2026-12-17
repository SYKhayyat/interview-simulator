// One answer in the report: its feedback, its measures, its recording and its
// transcript.
import type { RefObject } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import type { AnswerFeedback } from '@isim/core';
import { lostMs } from '@isim/core/lost-audio';
import { api, type TalkBackResult, type Turn } from '../../api.ts';
import { Link, Spinner } from '../../components.tsx';
import { AnswerAgain } from '../../interview/drill.tsx';
import { playable } from '../../lib/media.ts';
import { momentOf, watchPath } from '../../lib/playback.ts';
import { PitchAndSpeed } from '../prosody.tsx';
import { Evidence } from './evidence.tsx';
import { Flags, highlight, MeasureTiles } from './measures.tsx';
import { FlagCount } from './flag-count.tsx';
import { Grade, Signal, StarRow } from './parts.tsx';
import { ObjectionForm, Replies, SelfBadge, selfScoreOf } from './talk-back.tsx';

/** Present only for the report's owner: their own score, an objection to the note, and the replies. */
export interface AnswerTalkBack {
  reportId: string;
  feedback: Parameters<typeof selfScoreOf>[0];
  onSaved: (r: TalkBackResult) => void;
}

function Player(props: { url: string; audio: RefObject<HTMLAudioElement | null> }) {
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    let made: string | null = null;
    let gone = false;
    playable(props.url).then(
      (blob) => { if (!gone) setSrc((made = URL.createObjectURL(blob))); },
      // A browser that cannot decode it gets the file as it was recorded.
      () => { if (!gone) setSrc(props.url); },
    );
    return () => { gone = true; if (made) URL.revokeObjectURL(made); };
  }, [props.url]);
  if (!src) return <p class="small muted" role="status"><Spinner /> Loading your recording…</p>;
  return <audio ref={props.audio} controls src={src} class="audio" />;
}

/**
 * One answer, with its evidence in front of it: the claim, the words it comes
 * from and the number behind it, then what to change and how it could sound. The
 * rest waits behind a disclosure, so an open card stays short on a phone.
 */
export function AnswerCard(props: { interviewId: string; turn: Turn; fb?: AnswerFeedback; label: string; keepsFillers: boolean; open: boolean; again?: boolean; talkBack?: AnswerTalkBack }) {
  const { turn, fb } = props;
  const a = turn.answer!;
  const m = fb?.measures;
  const audio = useRef<HTMLAudioElement>(null);
  // The recording is fetched and converted only for a card that has been opened.
  const [seen, setSeen] = useState(false);
  /** Jumps the recording to a measured moment: the filler words and the tiles both point here. */
  const seek = (ms: number) => {
    const el = audio.current;
    if (!el) return;
    el.currentTime = Math.max(0, ms / 1000);
    void el.play().catch(() => { /* a browser that refuses still moved the playhead */ });
  };
  const lost = lostMs(a.lostAudio);
  return (
    <details class="card answer" id={`a-${turn.id}`} open={props.open}>
      <summary>
        <span class="answer-label">{props.label}</span>
        <span class="answer-q">{turn.prompt}</span>
        {fb?.score != null && <Grade score={fb.score} />}
        {m && <FlagCount m={m} />}
        {fb && props.talkBack && <SelfBadge mine={selfScoreOf(props.talkBack.feedback, turn.id)} ours={fb.score ?? null} />}
      </summary>
      {fb && <p class="answer-note">{fb.note}</p>}
      {fb && props.talkBack && (
        <ObjectionForm id={props.interviewId} target={{ kind: 'note', reportId: props.talkBack.reportId, turnId: turn.id }}
          turnId={turn.id} feedback={props.talkBack.feedback} onSaved={props.talkBack.onSaved} />
      )}
      {props.talkBack && <Replies feedback={props.talkBack.feedback} turnId={turn.id} />}
      {fb && <Evidence m={fb.measures} quotes={fb.quotes} transcript={a.transcript} keepsFillers={props.keepsFillers}
        after={(q) => {
          const ms = props.again && a.audioKey ? momentOf(q, a.words) : null;
          return ms !== null && <Link to={watchPath(props.interviewId, turn.id, ms)} class="small">Hear this moment</Link>;
        }} />}
      {props.again && turn.kind !== 'closing' && <p class="answer-again-row"><AnswerAgain interviewId={props.interviewId} turnId={turn.id} small /></p>}
      {m && <Flags m={m} />}
      {fb?.star && <StarRow star={fb.star} label="Answer structure" />}
      {a.timedOut && <p class="small muted">This answer reached the time limit and was sent automatically.</p>}
      {lost >= 1000 && <p class="small muted">About {Math.round(lost / 1000)} seconds of this recording were lost: the microphone sent no sound at all. Gaps in the transcript there are not yours, and they are not counted against you.</p>}
      {fb?.improve && <div class="tip tip-improve"><h3>What to change</h3><p>{fb.improve}</p></div>}
      {fb?.say && (
        <div class="tip tip-say"><h3>Try saying it like this</h3><p>“{fb.say}”</p>
          {fb.say.includes('[') && <p class="small muted">Put your own details where you see [brackets].</p>}</div>
      )}
      <details class="answer-more" onToggle={(e) => { if (e.currentTarget.open) setSeen(true); }}>
        <summary>{fb ? 'What went well, your recording, and every number' : 'Your recording and transcript'}</summary>
        {fb?.good && <div class="tip tip-good"><h3>What went well</h3><p>{fb.good}</p></div>}
        {fb?.signals && fb.signals.length > 0 && <div class="signals">{fb.signals.map((s) => <Signal key={s.kind} s={s} />)}</div>}
        {m && <MeasureTiles m={m} keepsFillers={props.keepsFillers} onSeek={a.audioKey ? seek : undefined} />}
        {a.audioKey && seen && <Player url={api.audioUrl(props.interviewId, turn.id)} audio={audio} />}
        {a.audioKey && a.words.length > 0 && <PitchAndSpeed url={api.audioUrl(props.interviewId, turn.id)} words={a.words} audio={audio} />}
        <div class="transcript-details">
          <h3>Transcript</h3>
          <p class="transcript">{m ? highlight(a.transcript, m, a.audioKey ? seek : undefined) : a.transcript}</p>
        </div>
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
