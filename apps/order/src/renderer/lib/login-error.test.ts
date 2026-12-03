import { describe, expect, it } from 'vitest';
import {
  LOCKED_MESSAGE,
  NO_CONNECTION_MESSAGE,
  WRONG_PIN_MESSAGE,
  loginErrorMessage,
  loginLockedUntil,
} from './login-error';

const apiError = (code: string, status: number, message: string, details?: unknown) =>
  Object.assign(new Error(message), { code, status, details });

describe('loginErrorMessage', () => {
  it('a 401 from the server is a wrong PIN', () => {
    expect(loginErrorMessage(apiError('UNAUTHORIZED', 401, 'Authentication required'))).toBe("Noto'g'ri PIN");
    expect(loginErrorMessage({ code: 'UNAUTHORIZED', message: 'Authentication required' })).toBe(WRONG_PIN_MESSAGE);
    expect(loginErrorMessage({ status: 401 })).toBe(WRONG_PIN_MESSAGE);
  });

  it('a 409 shows what the server said', () => {
    const message = 'Oldingi urinish hali tugamadi, biroz kuting';
    expect(loginErrorMessage(apiError('CONFLICT', 409, message))).toBe(message);
    expect(loginErrorMessage({ code: 'CONFLICT', message })).toBe(message);
  });

  it('a lock is named as a lock, never as a wrong PIN', () => {
    expect(loginErrorMessage(apiError('LOCKED', 423, 'Account locked until 2026-12-03T10:00:00.000Z'))).toBe(LOCKED_MESSAGE);
  });

  it('a timeout or a network failure is a connection problem, not a wrong PIN', () => {
    const timeout = Object.assign(new Error('Server javob bermadi. Tarmoqni tekshiring.'), { code: 'NETWORK_ERROR' });
    expect(loginErrorMessage(timeout)).toBe("Server bilan aloqa yo'q. Manzil va Wi-Fi ni tekshiring.");
    expect(loginErrorMessage(new TypeError('Failed to fetch'))).toBe(NO_CONNECTION_MESSAGE);
  });

  it('a server fault is a connection problem, not a wrong PIN', () => {
    expect(loginErrorMessage(apiError('INTERNAL', 500, 'Internal server error'))).toBe(NO_CONNECTION_MESSAGE);
    expect(loginErrorMessage(apiError('UNKNOWN', 502, 'HTTP 502'))).toBe(NO_CONNECTION_MESSAGE);
    expect(loginErrorMessage({ code: 'SERVER_ERROR', message: 'Server error (500)' })).toBe(NO_CONNECTION_MESSAGE);
  });

  it('an unconfigured address or a thrown non-object is a connection problem', () => {
    expect(loginErrorMessage({ code: 'MASTER_URL_NOT_CONFIGURED' })).toBe(NO_CONNECTION_MESSAGE);
    expect(loginErrorMessage(undefined)).toBe(NO_CONNECTION_MESSAGE);
    expect(loginErrorMessage('boom')).toBe(NO_CONNECTION_MESSAGE);
  });

  it('a 409 with no text falls back to the connection message rather than an empty line', () => {
    expect(loginErrorMessage({ code: 'CONFLICT', message: '' })).toBe(NO_CONNECTION_MESSAGE);
  });
});

describe('loginLockedUntil', () => {
  const now = Date.UTC(2026, 11, 3, 9, 0, 0);

  it('uses the moment the server sent', () => {
    const err = apiError('LOCKED', 423, 'Account locked', { until: '2026-12-03T09:07:30.000Z' });
    expect(loginLockedUntil(err, now)?.toISOString()).toBe('2026-12-03T09:07:30.000Z');
  });

  it('falls back to five minutes when the server sent no usable moment', () => {
    expect(loginLockedUntil({ code: 'LOCKED' }, now)?.getTime()).toBe(now + 5 * 60 * 1000);
    expect(loginLockedUntil({ code: 'LOCKED', details: { until: 'soon' } }, now)?.getTime()).toBe(now + 5 * 60 * 1000);
  });

  it('is null for every failure that is not a lock', () => {
    expect(loginLockedUntil(apiError('UNAUTHORIZED', 401, 'Authentication required'), now)).toBeNull();
    expect(loginLockedUntil(new TypeError('Failed to fetch'), now)).toBeNull();
    expect(loginLockedUntil(null, now)).toBeNull();
  });
});
