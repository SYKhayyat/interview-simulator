// Small shared view pieces.
import type { ComponentChildren } from 'preact';
import { linkClick } from './router.ts';

export function Link(props: { to: string; class?: string; children: ComponentChildren; 'aria-current'?: 'page' | undefined }) {
  return (
    <a href={props.to} class={props.class} aria-current={props['aria-current']} onClick={(e) => linkClick(e as unknown as MouseEvent, props.to)}>
      {props.children}
    </a>
  );
}

export function Spinner(props: { label?: string }) {
  return <span class="spinner" role="status" aria-label={props.label ?? 'Loading'} />;
}

export function Loading(props: { label?: string }) {
  return <div class="center-block"><Spinner /> <span>{props.label ?? 'Loading…'}</span></div>;
}

export function ErrorBox(props: { message: string; onRetry?: () => void; children?: ComponentChildren }) {
  return (
    <div class="alert alert-error" role="alert">
      <p>{props.message}</p>
      {props.children}
      {props.onRetry && <button class="btn" onClick={props.onRetry}>Try again</button>}
    </div>
  );
}

/** Animated bars; `level` 0..1 drives the height, `active` animates by itself. */
export function Wave(props: { level?: number; active?: boolean; bars?: number }) {
  const n = props.bars ?? 24;
  const level = props.level ?? 0;
  return (
    <div class={`wave ${props.active ? 'wave-active' : ''}`} aria-hidden="true">
      {Array.from({ length: n }, (_, i) => {
        const shape = 0.35 + 0.65 * Math.abs(Math.sin((i + 1) * 1.7));
        const h = props.active ? undefined : `${Math.max(8, Math.min(100, level * 100 * shape * 1.4))}%`;
        return <span style={{ height: h, animationDelay: `${(i % 8) * 0.09}s` }} />;
      })}
    </div>
  );
}

/** Where you are in Set up → Interview → Report. */
export function Steps(props: { at: 1 | 2 | 3 }) {
  const names = ['Set up', 'Interview', 'Report'];
  return (
    <ol class="steps" aria-label="Progress">
      {names.map((n, i) => {
        const k = i + 1;
        const cls = k === props.at ? 'step-on' : k < props.at ? 'step-done' : '';
        return (
          <li key={n} class={cls} aria-current={k === props.at ? 'step' : undefined}>
            <span class="step-n" aria-hidden="true">{k < props.at ? '✓' : k}</span>{n}
          </li>
        );
      })}
    </ol>
  );
}

export function Tile(props: { label: string; value: ComponentChildren; sub?: ComponentChildren; flagged?: boolean }) {
  return (
    <div class={`tile ${props.flagged ? 'tile-flagged' : ''}`}>
      <div class="tile-label">{props.label}{props.flagged && <span class="flag" title="Flagged"> ⚑</span>}</div>
      <div class="tile-value">{props.value}</div>
      {props.sub && <div class="tile-sub">{props.sub}</div>}
    </div>
  );
}
