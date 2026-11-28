import { describe, expect, it } from 'vitest';

import type { DayClosePreview } from '@/api/day-close';
import type { FinanceDaily } from '@/api/finance';
import { dayCloseRoutes } from './day-close';
import { financeRoutes } from './finance';

// The close form sits beside the Kassa panel of the same day: its window figures are that day's naqd
// Kirim and Chiqim, so the arithmetic on screen agrees.
describe('the default close preview', () => {
  it('takes the day figures the Kassa panel shows', async () => {
    const preview = (await dayCloseRoutes('/api/day-close/current', 'GET', {})!.json()) as DayClosePreview;
    const day = (await financeRoutes('/api/finance/daily', 'GET', {})!.json()) as FinanceDaily;
    expect(preview.cashIn).toBe(day.ledger.money.kirim.naqd);
    expect(preview.cashOut).toBe(day.ledger.money.chiqim.naqd);
    expect(preview.cashIn).toBe('1765750');
    expect(preview.cashOut).toBe('685000');
    expect(preview.expected).toBe('1280750');
  });
});
