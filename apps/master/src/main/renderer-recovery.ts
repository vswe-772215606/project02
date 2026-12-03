/**
 * What to do when the admin window's renderer process dies.
 *
 * The API server lives in the main process and keeps serving the waiters, but
 * the till itself was left on a dead white window until someone restarted the
 * app. Reloading brings the screen back. A renderer that dies again at once
 * (a bad build, a broken GPU driver) must not reload forever, so only a few
 * reloads are allowed inside a short window.
 */
export const RELOAD_LIMIT = 3;
export const RELOAD_WINDOW_MS = 60_000;

export type ReloadDecision = { reload: boolean; recent: number[] };

/**
 * `recent` are the times of the reloads already made; the returned list
 * replaces it. `reason` is Electron's `RenderProcessGoneDetails.reason`.
 */
export function reloadDecision(reason: string, recent: readonly number[], now: number): ReloadDecision {
  const inWindow = recent.filter((at) => now - at < RELOAD_WINDOW_MS);
  if (reason === 'clean-exit') return { reload: false, recent: inWindow };
  if (inWindow.length >= RELOAD_LIMIT) return { reload: false, recent: inWindow };
  return { reload: true, recent: [...inWindow, now] };
}
