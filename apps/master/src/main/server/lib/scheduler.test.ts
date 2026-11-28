import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({
  runOwnerDayReports: vi.fn<() => Promise<void>>(),
  runScheduledMonthlyTelegram: vi.fn<() => Promise<void>>(),
}));
vi.mock('../services/finance-report.service', () => ({ financeReportService: m }));
vi.mock('../services/order.service', () => ({ orderService: { cancelStaleDraft: async () => false } }));
vi.mock('../repositories/order.repo', () => ({ orderRepo: { listStaleDraftIds: async () => [] } }));

import { startScheduler, stopScheduler } from './scheduler';

describe('scheduler: the owner day report (D21)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    m.runOwnerDayReports.mockReset().mockResolvedValue(undefined);
    m.runScheduledMonthlyTelegram.mockReset().mockResolvedValue(undefined);
  });
  afterEach(() => {
    stopScheduler();
    vi.useRealTimers();
  });

  it('runs at start-up (a till that was off catches up) and then every minute', async () => {
    startScheduler();
    expect(m.runOwnerDayReports).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(59_999);
    expect(m.runOwnerDayReports).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(m.runOwnerDayReports).toHaveBeenCalledTimes(2);
    expect(m.runScheduledMonthlyTelegram).toHaveBeenCalledTimes(2);
  });

  it('a failed run is logged, never thrown, and the next minute runs again', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    m.runOwnerDayReports.mockRejectedValue(new Error('db busy'));
    startScheduler();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(m.runOwnerDayReports).toHaveBeenCalledTimes(2);
    expect(log).toHaveBeenCalledWith('[scheduler] owner day report failed:', expect.any(Error));
  });
});
