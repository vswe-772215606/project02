/**
 * Waits for `p` at most `ms`. Resolves to its value, or to 'PENDING' when it has
 * not settled by then (it keeps running; this only stops waiting). A rejection
 * of `p` before the limit still rejects, so callers that must never throw catch it
 * themselves; one that arrives after the limit nobody awaits any more, so it is logged here.
 */
export function within<T>(p: Promise<T>, ms: number): Promise<T | 'PENDING'> {
  return new Promise((resolve, reject) => {
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      resolve('PENDING');
    }, ms);
    p.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        clearTimeout(timer);
        if (timedOut) console.error('[within] late failure', error);
        else reject(error);
      },
    );
  });
}
