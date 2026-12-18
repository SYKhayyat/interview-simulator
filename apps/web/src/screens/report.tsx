// The interview report. This file loads the interview and lays the sections
// out; each section lives in its own file under ./report/.
import { useEffect, useState } from 'preact/hooks';
import { aggregate, rewriteDelta } from '@isim/core';
import { interviewLabel, overallScore, questionCount, turnLabels } from '@isim/core/labels';
import { verdictBand } from '@isim/core/verdict';
import { api, ApiError, isStaff, type InterviewView, type Report, type TalkBackResult } from '../api.ts';
import { ErrorBox, Link, Loading, Steps } from '../components.tsx';
import { dateTime, STATUS_LABEL } from '../lib/format.ts';
import { useSession } from '../session.ts';
import { AggregatePanel } from './report/aggregate.tsx';
import { AnswerCard, type AnswerTalkBack } from './report/answer-card.tsx';
import { MoreDetail, OpensOnDemand } from './report/more-detail.tsx';
import { LastTime } from './report/last-time.tsx';
import { HearIt } from './report/hear-it.tsx';
import { ObjectionForm, QuickSelfRating, selfScoreOf, withChangedFeedback } from './report/talk-back.tsx';
import { Generating, type GenerationProgress } from './report/generating.tsx';
import { GoalLine } from './report/goal-line.tsx';
import { Grade, ScoreRing } from './report/parts.tsx';
import { AnswerAgain, DrillComparisonCard } from '../interview/drill.tsx';
import { SkillsCard } from './report/skills.tsx';
import { Rating } from './report/rating.tsx';
import { SharePanel } from './report/share-panel.tsx';
import { TracePanel } from './report/trace.tsx';

type ReportLoad = { kind: 'none' } | { kind: 'generating'; since: number } | { kind: 'error'; message: string; retry: boolean };


const REPORT_FAILED = 'The report could not be produced. Your interview is saved.';
export function ReportScreen(props: { id: string }) {
  const { me } = useSession();
  const [view, setView] = useState<InterviewView | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [rl, setRl] = useState<ReportLoad>({ kind: 'none' });
  const [progress, setProgress] = useState<GenerationProgress | null>(null);
  const [, tick] = useState(0);
  const staff = isStaff(me.account);

  const generate = async (force: boolean) => {
    setRl({ kind: 'generating', since: Date.now() });
    setProgress({ phase: 'reading', chars: 0 });
    try {
      const report = await api.reportStream(props.id, {
        onPhase: (p) => setProgress((x) => ({ phase: p, chars: x?.chars ?? 0 })),
        onToken: (t) => setProgress((x) => ({ phase: x?.phase ?? 'analyzing', chars: (x?.chars ?? 0) + t.length })),
      }, force);
      setView((v) => (v ? { ...v, report } : v));
      setRl(report.status === 'failed'
        ? { kind: 'error', message: REPORT_FAILED, retry: true }
        : { kind: 'none' });
    } catch (e) {
      const noAnswers = e instanceof ApiError && e.code === 'conflict';
      setRl({ kind: 'error', message: e instanceof ApiError ? e.message : 'The report could not be produced.', retry: !noAnswers });
    } finally {
      setProgress(null);
    }
  };

  useEffect(() => {
    api.view(props.id).then((v) => {
      setView(v);
      if (v.interview.status !== 'in_progress' && (!v.report || v.report.status === 'failed') && v.turns.some((t) => t.answer)) {
        // A failed report waits for the retry button; regenerating on every visit would spend twice per view (AUDIT 2.6).
        if (v.report?.status === 'failed') setRl({ kind: 'error', message: REPORT_FAILED, retry: true });
        else void generate(false);
      }
    }).catch((e) => setLoadError(e instanceof ApiError ? e.message : 'Could not load the interview.'));
  }, [props.id]);

  useEffect(() => {
    if (rl.kind !== 'generating') return;
    const t = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, [rl.kind]);

  if (loadError) return <div class="narrow"><ErrorBox message={loadError} /><p><Link to="/history">Back to History</Link></p></div>;
  if (!view) return <Loading />;

  const { interview, turns, report } = view;
  const answered = turns.filter((t) => t.answer);
  const owner = interview.ownerId === me.account.id;
  const labels = turnLabels(turns);
  // Talking back (§4.2): the owner's own score, objections and the replies, kept in this view.
  const onTalkBack = (r: TalkBackResult) => setView((v) => (v ? withChangedFeedback(v, r) : v));
  const talkBack = report?.status === 'ready' && owner ? { reportId: report.id, feedback: view.feedback, onSaved: onTalkBack } : undefined;

  return (
    <div class="report">
      {owner && <Steps at={3} />}
      <div class="report-head">
        <div>
          <h1>Interview report</h1>
          <p class="muted">
            {dateTime(interview.startedAt)} · {interview.targetRole ?? 'No target role'} · {interviewLabel(interview)}, {questionCount(interview.questions)} ·{' '}
            <span class={`status status-${interview.status}`}>{STATUS_LABEL[interview.status]}</span>
            {interview.deletedByUser && <span class="status status-deleted">Removed by user</span>}
          </p>
        </div>
        <div class="actions">
          {owner && answered.some((t) => t.answer?.audioKey) && <Link to={`/interviews/${interview.id}/watch`} class="btn">Watch it back</Link>}
          <Link to={staff && !owner ? '/team' : '/history'} class="btn">Back</Link>
        </div>
      </div>

      {interview.status === 'in_progress' && owner && (
        <div class="alert">This interview is still in progress. <Link to={`/interviews/${interview.id}/live`}>Continue it</Link></div>
      )}
      {interview.status === 'failed' && (
        <div class="alert alert-error">This interview failed: {interview.failureReason ?? 'an AI service did not respond'}. It does not count toward the daily limit.</div>
      )}
      {interview.status !== 'in_progress' && answered.length === 0 && (
        <div class="alert">No answers were recorded in this interview, so there is no report.</div>
      )}

      {rl.kind === 'generating' && <Generating since={rl.since} progress={progress} />}
      {rl.kind === 'generating' && owner && interview.drillTurnId && report?.status !== 'ready' && answered[0] && (
        <QuickSelfRating id={interview.id} turnId={answered[0].id} mine={selfScoreOf(view.feedback, answered[0].id)}
          onSaved={(g) => setView((v) => (v ? { ...v, feedback: [...v.feedback.filter((x) => x.id !== g.id), g] } : v))} />
      )}
      {rl.kind === 'error' && (
        <ErrorBox message={rl.message} onRetry={rl.retry ? () => void generate(true) : undefined} />
      )}

      {report?.status === 'ready' && rl.kind !== 'generating' && (
        <ReportBody view={view} report={report} owner={owner} keepsFillers={me.config.sttKeepsFillers}
          audioUrl={(turnId) => api.audioUrl(interview.id, turnId)} onTalkBack={onTalkBack} talkBack={talkBack} />
      )}

      {report?.status !== 'ready' && rl.kind !== 'generating' && answered.length > 0 && (
        <>
          <h2 class="section-title">Your answers</h2>
          {answered.map((t, i) => <AnswerCard key={t.id} interviewId={interview.id} audioUrl={api.audioUrl(interview.id, t.id)} turn={t} label={labels.get(t.id)!} keepsFillers={me.config.sttKeepsFillers} open={i === 0} talkBack={talkBack} />)}
        </>
      )}

      {staff && <TracePanel id={interview.id} />}
    </div>
  );
}

/**
 * A ready report's sections. The owner's screen and a shared link (or the
 * sample) both lay it out; `owner` adds what only the owner can do, and
 * `reader` words it for someone else reading it.
 */
export function ReportBody(props: {
  view: Pick<InterviewView, 'interview' | 'turns' | 'feedback' | 'rating'>;
  report: Report;
  owner: boolean;
  reader?: boolean;
  keepsFillers: boolean;
  audioUrl: (turnId: string) => string;
  onTalkBack?: (r: TalkBackResult) => void;
  talkBack?: AnswerTalkBack;
}) {
  const { view, report, owner, keepsFillers, talkBack } = props;
  const reader = !!props.reader;
  const { interview, turns } = view;
  const onTalkBack = props.onTalkBack ?? (() => {});
  const answered = turns.filter((t) => t.answer);
  const labels = turnLabels(turns);
  const overall = overallScore(report.answers);
  // The one praise line at the top (idea 17): what worked, from the answer that did it best.
  const worked = report.answers.filter((a) => a.good).sort((x, y) => (y.score ?? 0) - (x.score ?? 0))[0] ?? null;
  // Each answer's "you could say" wording shows once: under the first fix for
  // that answer (owner only), and then its answer card leaves it out.
  const saidAbove = new Map<string, number>();
  if (owner) {
    report.fixes.forEach((f, n) => {
      if (!saidAbove.has(f.turnId) && report.answers.some((a) => a.turnId === f.turnId && a.say)) saidAbove.set(f.turnId, n);
    });
  }
  const habits = aggregate(report.answers);
  const inMore = [
    habits.answers > 0 && 'the numbers',
    habits.answers > 0 && habits.delivery.length > 0 && (reader ? 'how it sounded' : 'how you sounded'),
    !!report.skills?.length && 'what the job asks for',
    !!report.sample && 'a stronger answer',
  ].filter((x) => x !== false);
  return (
    <>
      <OpensOnDemand />
      {!reader && interview.drillTurnId && <DrillComparisonCard interviewId={interview.id} />}
      {(report.verdict || overall !== null) && (
        <section class={`card verdict ${overall !== null ? 'report-hero' : ''}`}>
          {overall !== null && <ScoreRing score={overall} />}
          <div>
            <h2>{reader ? 'How it went' : 'How you did'}</h2>
            {/* One word for the score, worked out here: a stored band may carry an older scale's word. */}
            {overall !== null && <p class="verdict-grade"><Grade score={overall} /></p>}
            {overall !== null && <p class="band muted">{verdictBand(report.answers).band.reason}</p>}
            {worked?.good && <p class="worked-line">What worked: {worked.good} <a class="fix-ref" href={`#a-${worked.turnId}`}>{labels.get(worked.turnId) ?? 'Answer'}</a></p>}
            {report.verdict && <p class="verdict-text">{report.verdict}</p>}
            {report.confidence && <p class="small muted">Confidence: {report.confidence.level}. {report.confidence.reason}</p>}
          </div>
        </section>
      )}

      {/* The "Did you fix that?" card (idea 1): from the second report on. */}
      {owner && report.lastTime && <LastTime lastTime={report.lastTime} />}

      <nav class="jump" aria-label="Jump to">
        {report.fixes.length > 0 && <a href="#fixes">What to work on</a>}
        <a href="#answers">{reader ? 'The answers' : 'Your answers'}</a>
        {inMore.length > 0 && <a href="#more">More detail</a>}
        {owner && <a href="#next">Practice again</a>}
      </nav>

      {report.fixes.length > 0 && <section class="card fixes" id="fixes">
        <h2>Work on these {report.fixes.length === 3 ? '3 things' : ''} next</h2>
        <ol>
          {report.fixes.map((f, n) => {
            // The cheap version of "next time" examples (idea 16): the fix's own
            // answer already has a wording they could reuse — show it under the
            // first fix for that answer, and the answer card leaves it out.
            const say = owner && saidAbove.get(f.turnId) === n ? report.answers.find((a) => a.turnId === f.turnId)?.say ?? null : null;
            return (
              <li key={`${f.turnId}-${n}`}>
                <a href={`#a-${f.turnId}`} class="fix-ref">{labels.get(f.turnId) ?? 'Answer'}</a> {f.text}
                {f.model && labels.has(f.model) && <> <a href={`#a-${f.model}`} class="fix-ref">like {labels.get(f.model)}</a></>}
                {say && <p class="fix-say small muted">Next time, you could say: “{say}”</p>}
                {owner && <AnswerAgain interviewId={interview.id} turnId={f.turnId} small />}
                {owner && (
                  <ObjectionForm id={interview.id} target={{ kind: 'fix', reportId: report.id, index: n }} turnId={f.turnId}
                    feedback={view.feedback} onSaved={onTalkBack} />
                )}
              </li>
            );
          })}
        </ol>
      </section>}

      {/* All closed: the question, the grade and the flags show, and a click opens the rest. */}
      <h2 class="section-title" id="answers">{reader ? 'The answers' : 'Your answers'}</h2>
      {answered.map((t) => {
        const fb = report.answers.find((a) => a.turnId === t.id);
        return <AnswerCard key={t.id} interviewId={interview.id} audioUrl={t.answer?.audioKey ? props.audioUrl(t.id) : null} turn={t} fb={fb} label={labels.get(t.id)!} keepsFillers={keepsFillers} open={false} again={owner} talkBack={talkBack} trustQuotes={reader} sayAbove={saidAbove.has(t.id)} />;
      })}

      {/* Nothing is left out of the report, only tucked away: these wait behind one click. */}
      <MoreDetail names={inMore}>
        <AggregatePanel answers={report.answers} keepsFillers={keepsFillers} />
        <GoalLine goal={report.goal} keepsFillers={keepsFillers} />
        {!!report.skills?.length && <SkillsCard skills={report.skills} labels={labels} />}
        {report.sample && (() => {
          const sample = report.sample!;
          const original = answered.find((t) => t.id === sample.turnId)?.answer?.transcript ?? '';
          const d = original ? rewriteDelta(original, sample.text) : null;
          const changes = d ? [d.switchesToI, d.addsNumber, d.addsPlaceholder].filter(Boolean).length : 0;
          return (
            <section class="card sample" id="sample">
              <h2>Example of a strong answer to <a href={`#a-${sample.turnId}`} class="fix-ref">{labels.get(sample.turnId) ?? 'Answer'}</a></h2>
              <div class="diff">
                {original && <div class="diff-col"><h3>{reader ? 'What was said' : 'You said'}</h3><p class="transcript">{original}</p></div>}
                <div class="diff-col"><h3>A stronger version</h3><blockquote>{sample.text}</blockquote><HearIt text={sample.text} /></div>
              </div>
              {changes > 0 && d && (
                <ul class="small muted what-changed">
                  {d.switchesToI && <li>Switches from “we” ({d.weCount}×) to “I” for your own actions.</li>}
                  {d.addsNumber && <li>Adds a concrete number or result.</li>}
                  {d.addsPlaceholder && <li>Marks a real detail to fill in, shown in [brackets].</li>}
                </ul>
              )}
              <p class="small muted">Replace anything in [brackets] with your own real details.</p>
            </section>
          );
        })()}
      </MoreDetail>

      {owner && <SharePanel id={interview.id} />}

      {owner && <Rating id={interview.id} report={report} initial={view.rating?.score ?? null} initialComment={view.rating?.comment ?? ''} />}

      {owner && (
        <section class="card next-card" id="next">
          <h2>Ready for another round?</h2>
          <p class="muted">Pick one thing from “Work on these next” and try it on a fresh question.</p>
          <div class="actions">
            <Link to="/" class="btn btn-primary btn-lg">Practice again</Link>
            <Link to="/history" class="btn btn-lg">See my history</Link>
          </div>
        </section>
      )}
    </>
  );
}
