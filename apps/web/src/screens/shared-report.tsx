// A report someone shared, or the sample: the real report screen, read-only,
// for anyone with the address and no account. What it holds is what the owner
// chose to share; the server has already left the rest out.
import { useEffect, useState } from 'preact/hooks';
import { interviewLabel, questionCount } from '@isim/core/labels';
import { api, ApiError, type SharedSource, type SharedView } from '../api.ts';
import { ErrorBox, Link, Loading } from '../components.tsx';
import { dateTime } from '../lib/format.ts';
import { ReportBody } from './report.tsx';
import { AnswerCard } from './report/answer-card.tsx';
import { partsPhrase } from './report/share-panel.tsx';
import { turnLabels } from '@isim/core/labels';

export function SharedReport(props: { source: SharedSource }) {
  const [data, setData] = useState<{ view: SharedView; keepsFillers: boolean } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const sample = 'sample' in props.source;
  const key = 'token' in props.source ? props.source.token : 'sample';

  useEffect(() => {
    setData(null);
    setError(null);
    api.sharedView(props.source).then(setData).catch((e) =>
      setError(e instanceof ApiError ? e.message : 'Could not load this report.'));
  }, [key]);

  if (error) {
    return (
      <div class="narrow">
        <ErrorBox message={error} />
        <p><Link to="/">Practice an interview yourself</Link></p>
      </div>
    );
  }
  if (!data) return <Loading />;

  const { view, keepsFillers } = data;
  const { interview, turns, report } = view;
  const audioUrl = (turnId: string) => api.sharedAudioUrl(props.source, turnId);
  const answered = turns.filter((t) => t.answer);
  const labels = turnLabels(turns);
  const name = view.owner.firstName;

  return (
    <div class="report shared-report">
      <div class="report-head">
        <div>
          <h1>{sample ? 'A sample report' : `${name}'s interview report`}</h1>
          <p class="muted">
            {dateTime(interview.startedAt)} · {interview.targetRole ?? 'No target role'} · {interviewLabel(interview)}, {questionCount(interview.questions)}
          </p>
          <p class="small muted">
            {sample
              ? `A real practice interview by ${name}, shared whole: every score, note, transcript and recording, just as ${name} saw it.`
              : `Shared by ${name}. It shows ${partsPhrase(view.parts)}.`}
          </p>
        </div>
        <div class="actions">
          <Link to="/" class="btn btn-primary">Practice one yourself</Link>
        </div>
      </div>

      {report
        ? <ReportBody view={{ ...view, feedback: [], rating: null }} report={report} owner={false} reader keepsFillers={keepsFillers} audioUrl={audioUrl} />
        : (
          <>
            <div class="alert">The report for this interview is not ready yet.</div>
            {answered.map((t, i) => (
              <AnswerCard key={t.id} interviewId="" audioUrl={t.answer?.audioKey ? audioUrl(t.id) : null} turn={t}
                label={labels.get(t.id)!} keepsFillers={keepsFillers} open={i === 0} trustQuotes />
            ))}
          </>
        )}

      <section class="card next-card">
        <h2>Want a report like this?</h2>
        <p class="muted">Answer a few questions out loud and get the same kind of feedback on your own answers.</p>
        <div class="actions"><Link to="/" class="btn btn-primary btn-lg">Practice one yourself</Link></div>
      </section>
    </div>
  );
}
