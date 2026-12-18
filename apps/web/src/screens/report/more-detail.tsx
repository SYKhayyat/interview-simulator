// What a report tucks away, and what opens it again: the closed "More detail"
// section, links into closed sections, and printing.
import type { ComponentChildren } from 'preact';
import { useEffect } from 'preact/hooks';

/** "The numbers, how you sounded and a stronger answer": says what is inside before it is opened. */
export function listOf(names: string[]): string {
  const said = names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}` : names[0] ?? '';
  return said.charAt(0).toUpperCase() + said.slice(1);
}

/** Closed until asked for. Nothing without something to put in it. */
export function MoreDetail(props: { names: string[]; children: ComponentChildren }) {
  if (props.names.length === 0) return null;
  return (
    <details class="report-more" id="more">
      <summary class="card">
        <span class="report-more-title">More detail</span>
        <span class="muted small">{listOf(props.names)}</span>
      </summary>
      {props.children}
    </details>
  );
}

/** The closed sections to open so that `target` can be seen: itself, and any it sits in. */
export function closedAround(target: Element | null): HTMLDetailsElement[] {
  const closed: HTMLDetailsElement[] = [];
  for (let d = target?.closest('details') ?? null; d; d = d.parentElement?.closest('details') ?? null) {
    if (!d.open) closed.push(d);
  }
  return closed;
}

/**
 * Renders nothing. A link to a part of this page opens it first, so the browser
 * has somewhere to scroll to; printing opens everything, and closes it after.
 */
export function OpensOnDemand() {
  useEffect(() => {
    const click = (e: MouseEvent) => {
      const link = (e.target as Element | null)?.closest?.('a[href^="#"]');
      const id = link?.getAttribute('href')?.slice(1);
      if (id) closedAround(document.getElementById(id)).forEach((d) => { d.open = true; });
    };
    let opened: HTMLDetailsElement[] = [];
    const before = () => {
      // Added to, not replaced: some browsers announce one printing twice.
      const closed = [...document.querySelectorAll<HTMLDetailsElement>('details.answer:not([open]), details.report-more:not([open])')];
      closed.forEach((d) => { d.open = true; });
      opened.push(...closed);
    };
    const after = () => { opened.forEach((d) => { d.open = false; }); opened = []; };
    document.addEventListener('click', click);
    window.addEventListener('beforeprint', before);
    window.addEventListener('afterprint', after);
    return () => {
      document.removeEventListener('click', click);
      window.removeEventListener('beforeprint', before);
      window.removeEventListener('afterprint', after);
    };
  }, []);
  return null;
}
