// The tip on the answer just given. It is closed until it is asked for, so it
// never interrupts the next question; <details> opens by tap or keyboard.
import type { Hint } from '@isim/core';

/** Keyed by the turn it came with: a new tip is a new element, and starts closed. */
export function LastAnswerTip(props: { hint: Hint | null; turnId: string }) {
  if (!props.hint) return null;
  return (
    <details class="hint-line" key={props.turnId}>
      <summary>Tip on your last answer</summary>
      <p>{props.hint.text}</p>
    </details>
  );
}
