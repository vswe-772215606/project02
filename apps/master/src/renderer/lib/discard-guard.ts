import { useCallback, useEffect, useState } from 'react';

/**
 * Two-step leave for a form that holds typed money or a typed reason: the first Escape (or press of the cancel
 * control) with something typed does not close, it shows `DISCARD_WARNING`; only the second one leaves. Typing
 * again clears the warning, and a save that succeeded closes the form without asking (it calls the parent's close
 * directly, never `press`). The two-step state is the pure `pressClose` / `typedAgain`; `useDiscardGuard` only holds it.
 */
export const DISCARD_WARNING = "Kiritilgan ma'lumot o'chadi. Chiqish uchun yana Esc bosing.";

export type DiscardState = { warned: boolean };

export const FRESH_DISCARD: DiscardState = { warned: false };

/** One press of Escape / Bekor qilish / the corner X. Nothing typed: leave. Typed and not yet warned: warn. Warned: leave. */
export function pressClose(state: DiscardState, dirty: boolean): { close: boolean; state: DiscardState } {
  if (!dirty || state.warned) return { close: true, state: FRESH_DISCARD };
  return { close: false, state: { warned: true } };
}

/** The user typed or chose something again: the warning no longer applies. */
export function typedAgain(state: DiscardState): DiscardState {
  return state.warned ? FRESH_DISCARD : state;
}

/** True when `text` holds something the user typed (blanks do not count). */
export function isTyped(text: string): boolean {
  return text.trim() !== '';
}

/**
 * `dirty`: something typed that a close would throw away. `fingerprint`: changes whenever any field changes, which
 * clears the warning. `open`: a reopened form starts fresh. `press()` returns true when the caller should close now.
 */
export function useDiscardGuard(dirty: boolean, fingerprint: string, open: boolean) {
  const [state, setState] = useState<DiscardState>(FRESH_DISCARD);

  useEffect(() => {
    setState((s) => typedAgain(s));
  }, [fingerprint]);
  useEffect(() => {
    if (!open) setState(FRESH_DISCARD);
  }, [open]);

  const press = useCallback((): boolean => {
    const step = pressClose(state, dirty);
    setState(step.state);
    return step.close;
  }, [state, dirty]);

  return { warning: state.warned ? DISCARD_WARNING : null, press };
}
