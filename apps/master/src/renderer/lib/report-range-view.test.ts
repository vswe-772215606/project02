import { describe, expect, it } from 'vitest';

import type { DayMoney, MonthlyDayRow, MonthlyReport, SummaryReport } from '@/api/reports';
import { MONTH_TABLE_HEAD, monthlyRowCells, monthlyTiles, monthlyTotalsRow, rangeCashView, rangeFoydaRows } from './report-range-view';

const NB = ' ';
const n = (s: string) => Number(s);

// A two-day period built from e2e/17-kassa-karta: day 1 Sotuv 114 000 (Ovqat jami 120 000 less Chegirma 6 000),
// Tan narx 62 000, Xarajat 50 000, Foyda 114 000 - 62 000 - 50 000 = 2 000; Kirim naqd 60 000 + karta 50 000 = 110 000;
// Chiqim naqd 30 000 + karta 20 000 = 50 000; Kassa 60 000 - 30 000 = 30 000. Day 2 is quiet.
const money: DayMoney = {
  sotuv: '114000', xizmatHaqi: '10000', tanNarx: '62000',
  kirim: { naqd: '60000', karta: '50000', jami: '110000' },
  chiqim: { naqd: '30000', karta: '20000', jami: '50000' },
  xarajat: '50000', kassa: '30000', foyda: '2000',
};

const summary = {
  from: '2026-10-01', to: '2026-10-02',
  incomes: {
    byMenuCategory: [{ categoryId: 'c', categoryName: 'Taomlar', qty: 5, revenue: '120000', cogs: '62000', profit: '58000' }],
    totals: { qty: 5, revenue: '120000', cogs: '62000', profit: '58000' },
    other: { debtRepaid: '10000', expenseReturns: '0' },
    salesByPaymentMethod: { cash: '60000', card: '40000', debt: '24000' },
  },
  pnl: { expensesByCategory: [], revenue: '114000', grossRevenue: '120000', discount: '6000', cogs: '62000', operatingExpense: '50000', profit: '2000' },
  money,
  chiqimByCategory: [{ categoryName: 'Operatsion', amount: '50000' }],
  waiterPayouts: '0',
  cash: { expensesByCategory: [], salesInflow: '100000', debtRepaid: '10000', expenseReturns: '0', totalIn: '110000', totalOut: '50000', farq: '60000' },
} as unknown as SummaryReport;

describe('rangeFoydaRows', () => {
  it('Ovqat jami - Chegirma = Sotuv, then - Tan narx - Xarajat = Foyda, every line read', () => {
    const rows = rangeFoydaRows(summary);
    expect(rows.map((r) => [r.label, r.value])).toEqual([
      ['Ovqat jami', '120000'], ['− Chegirma', '-6000'], ['Sotuv', '114000'], ['− Tan narx', '-62000'], ['− Xarajat', '-50000'], ['Foyda', '2000'],
    ]);
    expect(n(rows[0]!.value) + n(rows[1]!.value)).toBe(n(rows[2]!.value));
    expect(n(rows[2]!.value) + n(rows[3]!.value) + n(rows[4]!.value)).toBe(n(rows[5]!.value));
  });
  it('a period without Chegirma prints 0, never -0', () => {
    const rows = rangeFoydaRows({ ...summary, pnl: { ...summary.pnl, discount: '0' } } as SummaryReport);
    expect(rows[1]!.value).toBe('0');
  });
});

describe('rangeCashView', () => {
  const v = rangeCashView(summary);
  it('Kirim: Naqd to\'lov + Karta to\'lov + Nasiya to\'lovi + Qaytgan avans = Kirim', () => {
    expect(v.kirim.map((r) => r.label)).toEqual(["Naqd to'lov", "Karta to'lov", "Nasiya to'lovi", 'Qaytgan avans', 'Kirim']);
    expect(v.kirim.slice(0, -1).reduce((s, r) => s + n(r.value), 0)).toBe(n(v.kirim.at(-1)!.value));
  });
  // C7: one list adds up. The categories are the parts of Chiqim (they sum to it); Naqd and Karta are not
  // more parts but the same total split by payment method, shown after it as Shundan naqd / Shundan karta.
  it('Chiqim: the parts (from chiqimByCategory), then Chiqim, then Shundan naqd / Shundan karta', () => {
    expect(v.chiqim.map((r) => [r.label, r.value])).toEqual([['Operatsion', '50000'], ['Chiqim', '50000'], ['Shundan naqd', '30000'], ['Shundan karta', '20000']]);
    const total = v.chiqim.findIndex((r) => r.label === 'Chiqim');
    expect(v.chiqim.slice(0, total).reduce((s, r) => s + n(r.value), 0)).toBe(n(v.chiqim[total]!.value));
    expect(n(v.chiqim[total + 1]!.value) + n(v.chiqim[total + 2]!.value)).toBe(n(v.chiqim[total]!.value));
  });
  it('a range with waiter payouts lists Ofitsiantlarga berildi among the parts of Chiqim (C1)', () => {
    // Operatsion 50 000 + Ofitsiantlarga berildi 25 000 = Chiqim 75 000 (naqd 55 000, karta 20 000).
    const paid = { ...summary, waiterPayouts: '25000', money: { ...money, chiqim: { naqd: '55000', karta: '20000', jami: '75000' }, kassa: '5000' } } as SummaryReport;
    const rows = rangeCashView(paid).chiqim;
    expect(rows.map((r) => [r.label, r.value])).toEqual([
      ['Operatsion', '50000'], ['Ofitsiantlarga berildi', '25000'], ['Chiqim', '75000'], ['Shundan naqd', '55000'], ['Shundan karta', '20000'],
    ]);
    expect(n(rows[0]!.value) + n(rows[1]!.value)).toBe(n(rows[2]!.value));
    expect(rangeCashView(summary).chiqim.map((r) => r.label)).not.toContain('Ofitsiantlarga berildi');
  });
  it('Kassa is the signed cash-only figure, and no Karta line repeats the card figures of the rows above', () => {
    expect(v.kassa).toEqual({ label: 'Kassa', value: `+30${NB}000`, tone: 'good' });
    expect(v).not.toHaveProperty('karta');
    expect(60000 - 30000).toBe(n(summary.money.kassa));
  });
});

describe('monthlyTiles', () => {
  const report = {
    month: '2026-10',
    totals: { closedOrders: 12, canceledOrders: 1, outstandingDebtEndOfMonth: '14000', money },
    daily: [],
  } as unknown as MonthlyReport;
  it('Kirim with its Naqd/Karta hint, Sotuv, Xizmat haqi, Chiqim, Foyda, Kassa (faqat naqd), Qarz qoldig\'i, Buyurtmalar', () => {
    const t = monthlyTiles(report);
    expect(t.map((x) => x.label)).toEqual(['Kirim', 'Sotuv', 'Xizmat haqi', 'Chiqim', 'Foyda', 'Kassa', "Qarz qoldig'i", 'Buyurtmalar']);
    expect(t[0]).toMatchObject({ value: `110${NB}000`, hint: `Naqd 60${NB}000 · Karta 50${NB}000` });
    expect(t[2]).toMatchObject({ hint: 'Ofitsiantlarniki' });
    expect(t[4]).toMatchObject({ value: `2${NB}000`, hint: 'Sotuv − Tan narx − Xarajat' });
    expect(t[5]).toMatchObject({ value: `+30${NB}000`, hint: 'Faqat naqd' });
  });
});

describe('monthlyRowCells and the table head', () => {
  it('the columns are Sana, Buyurtmalar, Sotuv, Tan narx, Xarajat, Foyda, Chiqim, Kassa, Qarz qoldig\'i', () => {
    expect([...MONTH_TABLE_HEAD]).toEqual(['Sana', 'Buyurtmalar', 'Sotuv', 'Tan narx', 'Xarajat', 'Foyda', 'Chiqim', 'Kassa', "Qarz qoldig'i"]);
  });
  it('reads each cell from the row money, so Foyda can be checked against its terms', () => {
    const c = monthlyRowCells({ money } as unknown as MonthlyDayRow);
    expect(c).toMatchObject({ sotuv: `114${NB}000`, tanNarx: `62${NB}000`, xarajat: `50${NB}000`, foyda: `2${NB}000`, chiqim: `50${NB}000`, kassa: `+30${NB}000` });
    expect(114000 - 62000 - 50000).toBe(n(money.foyda));
  });
  it('Kassa is signed like the tiles and the drawer: + on zero and above, - below', () => {
    const cell = (kassa: string) => monthlyRowCells({ money: { ...money, kassa } } as unknown as MonthlyDayRow).kassa;
    expect([cell('30000'), cell('0'), cell('-40000')]).toEqual([`+30${NB}000`, '+0', `-40${NB}000`]);
  });
  it("the month's totals row reads monthly.totals.money, so Foyda can be checked against the month's Sotuv, Tan narx and Xarajat", () => {
    const totals = { closedOrders: 12, canceledOrders: 1, outstandingDebtEndOfMonth: '14000', money: { ...money, sotuv: '228000', tanNarx: '124000', xarajat: '100000', foyda: '4000', kassa: '60000' } };
    const row = monthlyTotalsRow({ month: '2026-10', totals, daily: [] } as unknown as MonthlyReport);
    expect(row.money).toBe(totals.money);
    expect({ orders: row.sales.closedOrders, debt: row.debtSnapshot.outstandingTotal }).toEqual({ orders: 12, debt: '14000' });
    const c = monthlyRowCells(row);
    expect({ sotuv: c.sotuv, tanNarx: c.tanNarx, xarajat: c.xarajat, foyda: c.foyda }).toEqual({ sotuv: `228${NB}000`, tanNarx: `124${NB}000`, xarajat: `100${NB}000`, foyda: `4${NB}000` });
    expect(228000 - 124000 - 100000).toBe(4000);
  });
});
