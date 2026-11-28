import { describe, expect, it } from 'vitest';

import type { DailyReport, MonthlyReport, SummaryReport } from '@/api/reports';
import { dayKey } from './util';
import { reportsRoutes } from './reports';

// The gallery's reports must add up the way the server's do (money rules D17).
const get = async <T>(path: string): Promise<T> => (await reportsRoutes(path, 'GET', {})!.json()) as T;
const n = (v: string) => Number(v);

describe('gallery reports fixture', () => {
  it("the day's Chiqim rows carry Naqd or Karta and Naqd + Karta = Chiqim", async () => {
    const r = await get<DailyReport>('/api/reports/daily');
    expect(r.expenses.items.every((e) => e.paymentMethod === 'CASH' || e.paymentMethod === 'CARD')).toBe(true);
    const m = r.ledger.money;
    expect(n(m.chiqim.naqd) + n(m.chiqim.karta)).toBe(n(m.chiqim.jami));
    expect(n(m.kirim.naqd) + n(m.kirim.karta)).toBe(n(m.kirim.jami));
    expect(n(m.sotuv) - n(m.tanNarx) - n(m.xarajat)).toBe(n(m.foyda));
  });

  it("a range's money is the sum of its days, its Foyda follows its terms and its Chiqim bullets add up", async () => {
    const to = dayKey();
    const r = await get<SummaryReport>(`/api/reports/summary?from=${to.slice(0, 7)}-01&to=${to}`);
    const m = r.money;
    expect(n(m.sotuv) - n(m.tanNarx) - n(m.xarajat)).toBe(n(m.foyda));
    expect(n(m.kirim.naqd) + n(m.kirim.karta)).toBe(n(m.kirim.jami));
    expect(n(m.chiqim.naqd) + n(m.chiqim.karta)).toBe(n(m.chiqim.jami));
    expect(n(m.kirim.naqd) - n(m.chiqim.naqd)).toBe(n(m.kassa));
    expect(r.chiqimByCategory.reduce((s, c) => s + n(c.amount), 0)).toBe(n(m.chiqim.jami));
    expect(n(r.pnl.profit)).toBe(n(m.foyda));
  });

  it("a month's rows each carry money that follows its terms, and the totals are the sum of the rows", async () => {
    const r = await get<MonthlyReport>(`/api/reports/monthly?month=${dayKey().slice(0, 7)}`);
    for (const row of r.daily) expect(n(row.money.sotuv) - n(row.money.tanNarx) - n(row.money.xarajat)).toBe(n(row.money.foyda));
    const total = (pick: (m: MonthlyReport['totals']['money']) => string) => r.daily.reduce((s, d) => s + n(pick(d.money)), 0);
    expect({ foyda: n(r.totals.money.foyda), kassa: n(r.totals.money.kassa), chiqim: n(r.totals.money.chiqim.jami) })
      .toEqual({ foyda: total((m) => m.foyda), kassa: total((m) => m.kassa), chiqim: total((m) => m.chiqim.jami) });
  });

  it('the category table adds up: Ovqat jami - Tan narx = Ustama on every row and in Jami', async () => {
    const to = dayKey();
    const r = await get<SummaryReport>(`/api/reports/summary?from=${to.slice(0, 7)}-01&to=${to}`);
    for (const c of r.incomes.byMenuCategory) expect(n(c.revenue) - n(c.cogs)).toBe(n(c.profit));
    expect(n(r.incomes.totals.revenue) - n(r.incomes.totals.cogs)).toBe(n(r.incomes.totals.profit));
  });
});
