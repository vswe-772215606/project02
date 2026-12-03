/**
 * Every REST call to the master is bounded. A till that is switched off, or a
 * network drop in the middle of a request, has to end in a message the waiter
 * can act on — not in a button that stays busy for ever.
 */
export const REQUEST_TIMEOUT_MS = 10_000;
export const NETWORK_ERROR_CODE = 'NETWORK_ERROR';
export const NETWORK_ERROR_MESSAGE = 'Server javob bermadi. Tarmoqni tekshiring.';

export type NetworkError = Error & { code: string };

export function networkError(): NetworkError {
  return Object.assign(new Error(NETWORK_ERROR_MESSAGE), { code: NETWORK_ERROR_CODE });
}

/**
 * Runs `run` with an abort signal that fires after `timeoutMs`. A timeout and a
 * transport failure (anything `run` rejects with) both surface as the same
 * network error; an HTTP answer of any status is `run`'s to return, so a slow
 * server is never mistaken for a refusal such as a 401.
 */
export function withRequestTimeout<T>(
  run: (signal: AbortSignal) => Promise<T>,
  timeoutMs: number = REQUEST_TIMEOUT_MS,
): Promise<T> {
  const controller = new AbortController();
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      controller.abort();
      reject(networkError());
    }, timeoutMs);
    run(controller.signal).then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      () => {
        clearTimeout(timer);
        reject(networkError());
      },
    );
  });
}
