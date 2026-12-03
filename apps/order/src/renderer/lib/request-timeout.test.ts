import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  NETWORK_ERROR_CODE,
  NETWORK_ERROR_MESSAGE,
  REQUEST_TIMEOUT_MS,
  withRequestTimeout,
} from './request-timeout';

describe('withRequestTimeout', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('the limit is ten seconds', () => {
    expect(REQUEST_TIMEOUT_MS).toBe(10_000);
  });

  it('an answer in time is passed through and leaves no timer behind', async () => {
    await expect(withRequestTimeout(async () => 'ok')).resolves.toBe('ok');
    expect(vi.getTimerCount()).toBe(0);
  });

  it('a server that never answers is given up on after the limit, in Uzbek', async () => {
    let seen: AbortSignal | null = null;
    const pending = withRequestTimeout<string>((signal) => {
      seen = signal;
      return new Promise<string>(() => {});
    });
    const outcome = pending.then(
      () => null,
      (err: Error & { code?: string }) => err,
    );

    await vi.advanceTimersByTimeAsync(REQUEST_TIMEOUT_MS - 1);
    expect((seen as AbortSignal | null)?.aborted).toBe(false);

    await vi.advanceTimersByTimeAsync(1);
    const err = await outcome;
    expect(err?.message).toBe(NETWORK_ERROR_MESSAGE);
    expect(err?.code).toBe(NETWORK_ERROR_CODE);
    expect((seen as AbortSignal | null)?.aborted).toBe(true);
  });

  it('a transport failure reads the same as a timeout, not as the raw English error', async () => {
    const failing = withRequestTimeout(async () => {
      throw new TypeError('Failed to fetch');
    });
    await expect(failing).rejects.toMatchObject({
      message: NETWORK_ERROR_MESSAGE,
      code: NETWORK_ERROR_CODE,
    });
    expect(vi.getTimerCount()).toBe(0);
  });

  it('a timeout is not a session loss: the error carries no 401 and no UNAUTHORIZED', async () => {
    const pending = withRequestTimeout<string>(() => new Promise<string>(() => {}), 50);
    const outcome = pending.then(
      () => null,
      (err: Error & { code?: string; status?: number }) => err,
    );
    await vi.advanceTimersByTimeAsync(50);
    const err = await outcome;
    expect(err?.code).not.toBe('UNAUTHORIZED');
    expect(err?.status).toBeUndefined();
  });
});
