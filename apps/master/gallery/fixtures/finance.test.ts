import { describe, expect, it } from 'vitest';

import type { FinanceDaily } from '@/api/finance';
import { financeRoutes } from './finance';

// The gallery's day must add up the way the server's does: Kassa = naqd Kirim - naqd Chiqim,
// Foyda = Sotuv - Tan narx - Xarajat, and Kunlik moliya's drawer is that Kassa.
const day = async (date?: string): Promise<FinanceDaily> => {
  const res = financeRoutes(`/api/finance/daily${date ? `?date=${date}` : ''}`, 'GET', {});
  return (await res!.json()) as FinanceDaily;
};
const n = (v: string) => Number(v);

describe.each([['today', undefined], ['another day', '2026-03-04']])('gallery finance fixture, %s', (_name, date) => {
  it('adds up as shown', async () => {
    const d = await day(date);
    const m = d.money;
    expect({
      kassa: n(m.kassa), foyda: n(m.foyda), kirim: n(m.kirim.jami), chiqim: n(m.chiqim.jami), drawer: n(d.drawer.movement),
    }).toEqual({
      kassa: n(m.kirim.naqd) - n(m.chiqim.naqd),
      foyda: n(m.sotuv) - n(m.tanNarx) - n(m.xarajat),
      kirim: n(m.kirim.naqd) + n(m.kirim.karta),
      chiqim: n(m.chiqim.naqd) + n(m.chiqim.karta),
      drawer: n(m.kassa),
    });
    expect(d.ledger.money).toEqual(m);
    expect(n(m.foyda)).toBe(n(d.pnl.profit));
  });
});

describe('gallery finance fixture, today', () => {
  it('shows Naqd from the cash lines, the card expense and the service line apart from the dishes', async () => {
    const d = await day();
    expect(n(d.money.kirim.naqd)).toBe(n(d.cashflow.cashIn) + n(d.cashflow.debtRepaidCash) + n(d.cashflow.expenseReturns));
    expect(n(d.money.chiqim.karta)).toBe(95000);
    expect(d.operatingExpenses.filter((e) => e.paymentMethod === 'CARD').map((e) => e.id)).toEqual(['x-12']);
    expect(d.serviceLine.qty).toBeGreaterThan(0);
    expect(d.mealSales.some((m) => m.isService)).toBe(false);
    expect(n(d.mealSalesTotal.revenue)).toBe(d.mealSales.reduce((s, m) => s + n(m.revenue), 0));
  });
});
