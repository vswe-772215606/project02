/**
 * What the PIN screen says when a login fails. Only a refusal the server
 * actually made for the PIN may read "wrong PIN"; a till that is off, a bad
 * address or a dropped network must not send the waiter re-typing a PIN that
 * was right all along.
 */
export const WRONG_PIN_MESSAGE = "Noto'g'ri PIN";
export const LOCKED_MESSAGE = 'Hisob bloklangan';
export const NO_CONNECTION_MESSAGE = "Server bilan aloqa yo'q. Manzil va Wi-Fi ni tekshiring.";

const DEFAULT_LOCK_MS = 5 * 60 * 1000;

type LoginErrorFields = {
  code?: unknown;
  status?: unknown;
  message?: unknown;
  details?: unknown;
};

function fieldsOf(err: unknown): LoginErrorFields {
  return typeof err === 'object' && err !== null ? (err as LoginErrorFields) : {};
}

function isLocked(fields: LoginErrorFields): boolean {
  return fields.code === 'LOCKED' || fields.status === 423;
}

/**
 * When a locked account opens again, or null when the failure is not a lock.
 * The server sends the moment in `details.until`; without it the lock is taken
 * to be the server's five minutes from `now`.
 */
export function loginLockedUntil(err: unknown, now: number): Date | null {
  const fields = fieldsOf(err);
  if (!isLocked(fields)) return null;

  const details = fields.details;
  const until = typeof details === 'object' && details !== null
    ? (details as { until?: unknown }).until
    : undefined;
  if (typeof until === 'string' || typeof until === 'number') {
    const parsed = new Date(until);
    if (!Number.isNaN(parsed.getTime())) return parsed;
  }
  return new Date(now + DEFAULT_LOCK_MS);
}

export function loginErrorMessage(err: unknown): string {
  const fields = fieldsOf(err);

  if (isLocked(fields)) return LOCKED_MESSAGE;
  if (fields.code === 'UNAUTHORIZED' || fields.status === 401) return WRONG_PIN_MESSAGE;
  if (fields.code === 'CONFLICT' || fields.status === 409) {
    return typeof fields.message === 'string' && fields.message !== ''
      ? fields.message
      : NO_CONNECTION_MESSAGE;
  }
  // Network failure, timeout, 5xx, an unconfigured address: the PIN was never judged.
  return NO_CONNECTION_MESSAGE;
}
