import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { within } from './within';

describe('within', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('gives the value of a promise that resolves at 1 s within 5 s', async () => {
    const p = new Promise<string>((resolve) => setTimeout(() => resolve('SENT'), 1000));
    const result = within(p, 5000);
    await vi.advanceTimersByTimeAsync(1000);
    expect(await result).toBe('SENT');
  });

  it("gives 'PENDING' at 5 s for one that never settles", async () => {
    const result = within(new Promise<string>(() => {}), 5000);
    await vi.advanceTimersByTimeAsync(4999);
    let settled = false;
    void result.then(() => { settled = true; });
    await Promise.resolve();
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(await result).toBe('PENDING');
  });
});
