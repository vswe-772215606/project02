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

  it("the preview day's Hisobot adds up: bullets + payouts, Kiritilgan - Bekor + payouts, Naqd + Karta and the expense rows + payouts all equal Chiqim (the Keldi purchase is in all of them)", async () => {
    const r = await get<DailyReport>('/api/reports/daily');
    const m = r.ledger.money;
    const chiqim = n(m.chiqim.jami);
    // A waiter payout is naqd Chiqim (D16) but not an expense row: it is the one part outside the expense lists.
    const payouts = n(r.ledger.outflow.waiterPayouts);
    expect(payouts).toBe(40000);
    const rows = r.expenses.items.reduce((s, e) => s + n(e.signedAmount), 0) + payouts;
    expect({
      bullets: r.expenses.byCategory.reduce((s, c) => s + n(c.amount), 0) + payouts,
      enteredLessUndone: n(r.expenses.gross) - n(r.checks.expenses.sameDayReversalAmount) + payouts,
      split: n(m.chiqim.naqd) + n(m.chiqim.karta),
      rows,
      cashOut: n(r.cashflow.cashOut),
    }).toEqual({ bullets: chiqim, enteredLessUndone: chiqim, split: chiqim, rows: chiqim, cashOut: chiqim });
    expect(r.expenses.byCategory.map((c) => c.categoryName).sort()).toEqual(['Mahsulot xaridi', 'Operatsion']);
    expect(r.expenses.items.filter((e) => e.categoryId === 'seed-cat-ingredients').map((e) => n(e.amount))).toEqual([100000]);
    // the Keldi purchase is Chiqim, not Xarajat: Foyda = Sotuv - Tan narx - Xarajat and Kassa = naqd Kirim - naqd Chiqim.
    expect(n(m.sotuv) - n(m.tanNarx) - n(m.xarajat)).toBe(n(m.foyda));
    expect(n(m.kirim.naqd) - n(m.chiqim.naqd)).toBe(n(m.kassa));
  });

  it("a month's totals are the sum of its rows for every word", async () => {
    const r = await get<MonthlyReport>(`/api/reports/monthly?month=${dayKey().slice(0, 7)}`);
    const t = r.totals.money;
    const rows = r.daily.map((d) => d.money);
    const total = (pick: (m: typeof t) => string) => rows.reduce((s, m) => s + n(pick(m)), 0);
    expect({
      sotuv: n(t.sotuv), xizmatHaqi: n(t.xizmatHaqi), tanNarx: n(t.tanNarx), xarajat: n(t.xarajat), foyda: n(t.foyda), kassa: n(t.kassa),
      kirimNaqd: n(t.kirim.naqd), kirimKarta: n(t.kirim.karta), kirimJami: n(t.kirim.jami),
      chiqimNaqd: n(t.chiqim.naqd), chiqimKarta: n(t.chiqim.karta), chiqimJami: n(t.chiqim.jami),
    }).toEqual({
      sotuv: total((m) => m.sotuv), xizmatHaqi: total((m) => m.xizmatHaqi), tanNarx: total((m) => m.tanNarx), xarajat: total((m) => m.xarajat),
      foyda: total((m) => m.foyda), kassa: total((m) => m.kassa),
      kirimNaqd: total((m) => m.kirim.naqd), kirimKarta: total((m) => m.kirim.karta), kirimJami: total((m) => m.kirim.jami),
      chiqimNaqd: total((m) => m.chiqim.naqd), chiqimKarta: total((m) => m.chiqim.karta), chiqimJami: total((m) => m.chiqim.jami),
    });
  });

  it("a range's money is the sum of its days, its Foyda follows its terms and its Chiqim bullets add up", async () => {
    const to = dayKey();
    const r = await get<SummaryReport>(`/api/reports/summary?from=${to.slice(0, 7)}-01&to=${to}`);
    const m = r.money;
    expect(n(m.sotuv) - n(m.tanNarx) - n(m.xarajat)).toBe(n(m.foyda));
    expect(n(m.kirim.naqd) + n(m.kirim.karta)).toBe(n(m.kirim.jami));
    expect(n(m.chiqim.naqd) + n(m.chiqim.karta)).toBe(n(m.chiqim.jami));
    expect(n(m.kirim.naqd) - n(m.chiqim.naqd)).toBe(n(m.kassa));
    // The parts of Chiqim: the same-rule categories and what waiters were paid (today's 40 000 is in the range).
    expect(n(r.waiterPayouts)).toBe(40000);
    expect(r.chiqimByCategory.reduce((s, c) => s + n(c.amount), 0) + n(r.waiterPayouts)).toBe(n(m.chiqim.jami));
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
