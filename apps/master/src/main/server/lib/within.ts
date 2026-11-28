/**
 * Waits for `p` at most `ms`. Resolves to its value, or to 'PENDING' when it has
 * not settled by then (it keeps running; this only stops waiting). A rejection
 * of `p` still rejects, so callers that must never throw catch it themselves.
 */
export function within<T>(p: Promise<T>, ms: number): Promise<T | 'PENDING'> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => resolve('PENDING'), ms);
    p.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}
