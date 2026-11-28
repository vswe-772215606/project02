/**
 * One job at a time, in arrival order. Day corrections run through one runner, so the profit
 * "before" of one correction is the "after" of the one ahead of it. Process-local: the master is
 * one process.
 */
export function createSerialRunner(): <T>(fn: () => Promise<T>) => Promise<T> {
  let tail: Promise<unknown> = Promise.resolve();
  return <T>(fn: () => Promise<T>): Promise<T> => {
    const next = tail.then(fn, fn);
    tail = next.catch(() => undefined);
    return next;
  };
}
