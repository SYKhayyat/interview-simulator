// The card shown while the report is being written.
import { Wave } from '../../components.tsx';

/** What the stream has reported so far: the phase, and how much text it has written. */
export type GenerationProgress = { phase: string; chars: number };

const PHASE_LABEL: Record<string, string> = { reading: 'Reading your answers…', analyzing: 'Writing the feedback…', saving: 'Saving…' };
const phaseLabel = (p?: string) => PHASE_LABEL[p ?? ''] ?? 'Writing your report…';

/** "Almost there · 3 / 5". The words carry the meaning, so color is only an extra. */
const GEN_STEPS = [['reading', 'Reading answers'], ['analyzing', 'Writing feedback'], ['saving', 'Saving']] as const;

export function Generating(props: { since: number; progress: GenerationProgress | null }) {
  const { progress } = props;
  return (
    <div class="card center-block gen-card" role="status">
      <h2>Writing your report</h2>
      <Wave active bars={20} />
      <p><strong>{phaseLabel(progress?.phase)}</strong> <span class="muted">{Math.round((Date.now() - props.since) / 1000)} s</span></p>
      <ol class="gen-steps" aria-hidden="true">
        {GEN_STEPS.map(([key, name], k) => {
          const at = GEN_STEPS.findIndex(([x]) => x === (progress?.phase ?? 'reading'));
          return <li key={key} class={k < at ? 'gen-done' : k === at ? 'gen-on' : ''}>{k < at ? '✓ ' : ''}{name}</li>;
        })}
      </ol>
      <p class="muted small">
        {progress && progress.chars > 0 ? `${progress.chars.toLocaleString()} characters written. ` : ''}This usually takes under a minute, and longer after many questions.
      </p>
    </div>
  );
}
