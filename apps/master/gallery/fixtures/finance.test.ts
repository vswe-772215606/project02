import { describe, expect, it } from 'vitest';

import type { FinanceDaily } from '@/api/finance';
import { xarajatSection } from '@/lib/day-money-view';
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

  it('obeys the server rule for Xarajat: counted expense rows + write-off losses, and no avans still waiting', async () => {
    const d = await day();
    // x-10 (an avans, Kutilmoqda) is cash out but not Xarajat; the undone x-15 pair cancels; the write-off is a loss of today.
    const counted = d.operatingExpenses
      .filter((e) => !(e.repayable && e.repayStatus === 'PENDING'))
      .reduce((sum, e) => sum + (e.status === 'REVERSAL' ? -n(e.amount) : n(e.amount)), 0);
    const losses = d.writeOffs.reduce((sum, w) => sum + n(w.amount), 0);
    expect({ xarajat: n(d.money.xarajat), section: n(d.operatingExpensesTotal.operating), pnl: n(d.pnl.operatingExpense) })
      .toEqual({ xarajat: counted + losses, section: counted + losses, pnl: counted + losses });
    expect(n(d.outflow.operatingExpense)).toBe(n(d.money.xarajat));
  });

  it("Kunlik moliya's Xarajat rows plus the write-off add up to Xarajat; the pending avans sits in its own block", async () => {
    const d = await day();
    const s = xarajatSection(d);
    const sum = (xs: string[]) => xs.reduce((a, x) => a + n(x), 0);
    expect(sum([...s.rows.map((r) => r.amount), ...s.writeOffRows.map((r) => r.amount)])).toBe(n(d.money.xarajat));
    expect(s.total).toBe(d.money.xarajat);
    expect(s.count).toBe(s.rows.length + s.writeOffRows.length);
    expect(s.avansRows.map((r) => [r.id, r.amount, r.status])).toEqual([['x-10', '200000', 'PENDING']]);
    expect(s.avansTotal).toBe('200000');
    expect(s.rows.map((r) => r.id)).not.toContain('x-10');
    // the same-day cancelled taxi pair is one struck row contributing 0, not +20 000 and -20 000
    expect(s.rows.filter((r) => r.cancelled).map((r) => [r.id, r.amount])).toEqual([['x-15', '0']]);
    expect(s.rows.map((r) => r.id)).not.toContain('x-15r');
  });

  it("the drawer's three parts of naqd Chiqim (Mahsulot xaridi, Ofitsiantlarga berildi, Boshqa) add up to money.chiqim.naqd, today and on a thin day", async () => {
    for (const d of [await day(), await day('2026-03-04')]) {
      const payouts = n(d.ledger.outflow.waiterPayouts);
      expect(n(d.outflow.cashOutNaqdIngredient) + payouts + n(d.outflow.cashOutNaqdOther)).toBe(n(d.money.chiqim.naqd));
    }
  });

  it("today's payouts are counted once: the ledger's total is its rows, inside naqd Chiqim and not in Boshqa", async () => {
    const d = await day();
    const rows = d.ledger.lines.waiterPayouts.reduce((s, p) => s + n(p.amount), 0);
    expect(rows).toBe(40000);
    expect(n(d.ledger.outflow.waiterPayouts)).toBe(rows);
    // Boshqa is the cash expense rows only: the non-card, non-avans-return rows net of the same-day undo.
    const cashRows = d.operatingExpenses
      .filter((e) => e.paymentMethod === 'CASH')
      .reduce((s, e) => s + (e.status === 'REVERSAL' ? -n(e.amount) : n(e.amount)), 0);
    expect(n(d.outflow.cashOutNaqdOther)).toBe(cashRows);
    expect(n(d.outflow.cashOutNaqdIngredient)).toBe(n(d.outflow.purchasesTotal));
    // The same write-off rows on the panel and in the ledger.
    expect(d.ledger.lines.writeOffs).toEqual(d.writeOffs);
  });

  it('Mahsulot xaridi block: rows add up to its total, naqd + karta too, naqd is the drawer row; Tan narxsiz count is shown', async () => {
    for (const d of [await day(), await day('2026-03-04')]) {
      const fp = d.foodPurchases;
      expect(fp.items.reduce((s, i) => s + n(i.counted), 0)).toBe(n(fp.total));
      expect(n(fp.naqd) + n(fp.karta)).toBe(n(fp.total));
      expect(n(fp.naqd)).toBe(n(d.outflow.cashOutNaqdIngredient));
    }
    expect((await day()).missingCostCount).toBe(3);
  });

  it('on a discount day Ovqat jami - Chegirma is the Sotuv tile', async () => {
    const d = await day();
    expect(n(d.sales.discounts)).toBeGreaterThan(0);
    expect(n(d.mealSalesTotal.revenue) - n(d.sales.discounts)).toBe(n(d.money.sotuv));
  });
});
