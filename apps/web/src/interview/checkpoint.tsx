// The check-in: the report so far, over a practice interview that is paused
// behind it. Same sections as the final report, from the same analyzer, and a
// line saying plainly that the score is only up to here.
import { useEffect, useState } from 'preact/hooks';
import { GOALS, rewriteDelta, type GoalId } from '@isim/core';
import { interviewLabel, overallScore, turnLabels } from '@isim/core/labels';
import { api, ApiError, type Checkpoint, type Interview } from '../api.ts';
import { ErrorBox } from '../components.tsx';
import { AggregatePanel } from '../screens/report/aggregate.tsx';
import { AnswerCard } from '../screens/report/answer-card.tsx';
import { Generating, type GenerationProgress } from '../screens/report/generating.tsx';
import { Grade, ScoreRing } from '../screens/report/parts.tsx';
import { AnswerSeries } from '../screens/report/series.tsx';
import { useSession } from '../session.ts';

type Load =
  | { kind: 'loading'; since: number; progress: GenerationProgress | null }
  | { kind: 'ready'; data: Checkpoint }
  | { kind: 'error'; message: string };

export function CheckpointPanel(props: { interview: Interview; onClose: () => void }) {
  const { me } = useSession();
  const [load, setLoad] = useState<Load>({ kind: 'loading', since: Date.now(), progress: { phase: 'reading', chars: 0 } });
  const [attempt, setAttempt] = useState(0);
  const [note, setNote] = useState('');
  const [noteSaved, setNoteSaved] = useState(false);
  const [goal, setGoal] = useState<GoalId | null>(null);
  const [, tick] = useState(0);

  // The note is the one thing the candidate can tell the report that the measures
  // cannot: what they meant to fix. It is a timeline event, so it needs no schema.
  const saveNote = () => {
    const text = note.trim().slice(0, 240);
    if (!text) return;
    api.event(props.interview.id, 'checkpoint_note', null, { text });
    setNoteSaved(true);
  };

  // A goal is a habit the app measures, so the report can open its half time with whether it happened.
  const pickGoal = (id: GoalId) => {
    setGoal(id);
    api.event(props.interview.id, 'checkpoint_goal', null, { goal: id });
  };

  useEffect(() => {
    let gone = false;
    setLoad({ kind: 'loading', since: Date.now(), progress: { phase: 'reading', chars: 0 } });
    api.checkpointStream(props.interview.id, {
      onPhase: (phase) => { if (!gone) setLoad((l) => (l.kind === 'loading' ? { ...l, progress: { phase, chars: l.progress?.chars ?? 0 } } : l)); },
      onToken: (t) => { if (!gone) setLoad((l) => (l.kind === 'loading' ? { ...l, progress: { phase: l.progress?.phase ?? 'analyzing', chars: (l.progress?.chars ?? 0) + t.length } } : l)); },
    }).then(
      (data) => { if (!gone) setLoad({ kind: 'ready', data }); },
      (e) => {
        if (gone) return;
        const message = e instanceof ApiError ? e.message : 'The check-in could not be written.';
        api.event(props.interview.id, 'checkpoint_failed', null, { message });
        setLoad({ kind: 'error', message });
      },
    );
    return () => { gone = true; };
  }, [props.interview.id, attempt]);

  // The elapsed seconds on the writing card, and nothing else: the interview is paused.
  useEffect(() => {
    if (load.kind !== 'loading') return;
    const t = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, [load.kind]);

  return (
    <div class="checkpoint" role="dialog" aria-modal="true" aria-label="How you are doing so far">
      <div class="checkpoint-panel">
        <header class="checkpoint-head">
          <div>
            <h1>How you're doing so far</h1>
            <p class="muted small">
              {interviewLabel(props.interview)} · your interview is paused. The score below is only up to here, and it will change as you go on.
            </p>
          </div>
          <button class="btn btn-primary" onClick={props.onClose}>Back to the interview</button>
        </header>

        <div class="card checkpoint-note">
          <fieldset class="checkpoint-goals">
            <legend class="field-label">Pick one goal for the next answers (optional)</legend>
            {GOALS.filter((g) => g.id !== 'fillers' || me.config.sttKeepsFillers).map((g) => (
              <button key={g.id} type="button" class={`btn btn-sm ${goal === g.id ? 'btn-primary' : ''}`} aria-pressed={goal === g.id} onClick={() => pickGoal(g.id)}>{g.label}</button>
            ))}
          </fieldset>
          {goal && <p class="small muted" role="status">Your report will say whether it happened.</p>}
          <label class="field-label" for="checkpoint-note">Or a note to yourself (optional)</label>
          {noteSaved
            ? <p class="small muted">Saved. Your report will show it.</p>
            : (
              <>
                <textarea id="checkpoint-note" rows={2} maxLength={240} value={note}
                  placeholder="e.g. land the result before I stop"
                  onInput={(e) => setNote((e.currentTarget as HTMLTextAreaElement).value)} />
                <button class="btn btn-sm" disabled={!note.trim()} onClick={saveNote}>Save it for the report</button>
              </>
            )}
        </div>

        {load.kind === 'loading' && <Generating since={load.since} progress={load.progress} />}
        {load.kind === 'error' && (
          <ErrorBox message={load.message} onRetry={() => setAttempt((n) => n + 1)}>
            <div class="actions">
              <button class="btn" onClick={props.onClose}>Keep interviewing</button>
            </div>
          </ErrorBox>
        )}
        {load.kind === 'ready' && <SoFar data={load.data} keepsFillers={me.config.sttKeepsFillers} />}

        <div class="checkpoint-foot">
          <button class="btn btn-primary btn-lg" onClick={props.onClose}>Back to the interview</button>
        </div>
      </div>
    </div>
  );
}

function SoFar(props: { data: Checkpoint; keepsFillers: boolean }) {
  const { data } = props;
  const { report } = data;
  const overall = overallScore(report.answers);
  const labels = turnLabels(data.turns);
  // Follow-ups are answers too, so they can outnumber the questions planned.
  // The count reads in questions, with the follow-ups added beside it.
  const mains = data.turns.filter((t) => t.kind === 'question').length;
  const followUps = data.answered - mains;
  const sample = report.sample;
  const sampleTurn = sample ? data.turns.find((t) => t.id === sample.turnId) : undefined;
  const original = sampleTurn?.answer?.transcript ?? '';
  const delta = original && sample ? rewriteDelta(original, sample.text) : null;

  return (
    <div class="checkpoint-body">
      <p class="card checkpoint-count">
        <strong>{mains} of {data.total}</strong> questions answered{followUps > 0 ? `, with ${followUps} follow-up${followUps === 1 ? '' : 's'}` : ''}.
        {' '}This score covers the answers below and nothing more.
      </p>

      {(overall !== null || report.verdict) && (
        <section class={`card verdict ${overall !== null ? 'report-hero' : ''}`}>
          {overall !== null && <ScoreRing score={overall} />}
          <div>
            <h2>So far</h2>
            {report.band && <p class="band"><strong>{report.band.label}.</strong> <span class="muted">{report.band.reason}</span></p>}
            {overall !== null && <p class="verdict-grade"><Grade score={overall} /></p>}
            {report.verdict && <p class="verdict-text">{report.verdict}</p>}
          </div>
        </section>
      )}

      <AggregatePanel answers={report.answers} own />
      <AnswerSeries answers={report.answers} labels={labels} keepsFillers={props.keepsFillers} />

      {report.fixes.length > 0 && (
        <section class="card fixes">
          <h2>Work on these</h2>
          <ol>
            {report.fixes.map((f, n) => (
              <li key={`${f.turnId}-${n}`}><span class="fix-ref">{labels.get(f.turnId) ?? 'Answer'}</span> {f.text}</li>
            ))}
          </ol>
        </section>
      )}

      {sample && sampleTurn && (
        <section class="card sample">
          <h2>A stronger way to say it</h2>
          <div class="diff">
            {original && <div class="diff-col"><h3>You said</h3><p class="transcript">{original}</p></div>}
            <div class="diff-col"><h3>A stronger version</h3><blockquote>{sample.text}</blockquote></div>
          </div>
          {delta && (delta.switchesToI || delta.addsNumber || delta.addsPlaceholder) && (
            <ul class="small muted what-changed">
              {delta.switchesToI && <li>Switches from “we” ({delta.weCount}×) to “I” for your own actions.</li>}
              {delta.addsNumber && <li>Adds a concrete number or result.</li>}
              {delta.addsPlaceholder && <li>Marks a real detail to fill in, shown in [brackets].</li>}
            </ul>
          )}
        </section>
      )}

      <h2 class="section-title">Your answers so far</h2>
      {data.turns.map((t, i) => (
        <AnswerCard key={t.id} interviewId={data.report.interviewId} turn={t} fb={report.answers.find((a) => a.turnId === t.id)}
          label={labels.get(t.id)!} keepsFillers={props.keepsFillers} open={i === 0} />
      ))}
    </div>
  );
}
