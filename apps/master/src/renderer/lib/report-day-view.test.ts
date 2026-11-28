import { describe, expect, it } from 'vitest';

import type { DailyReport } from '@/api/reports';
import { cashflowView, expenseCategoryRows, expenseSummaryNote, expenseSummaryRows, foydaRows, grandSummaryGroups, orderDiscountText, orderMoneyText, orderPayLines, ORDERS_FIGURES, ordersTotals, paymentLabel, pnlTiles, rowValue } from './report-day-view';

const NB = ' ';
// The day of e2e/17-kassa-karta: Sotuv 114 000 (Osh 2 x 45 000 + Somsa 3 x 8 000), Xizmat haqi 10 000, Tan narx 62 000.
// Kirim: Naqd 60 000; Karta 40 000 + nasiya to'lovi 10 000 = 50 000; jami 110 000.
// Chiqim: entered 55 000 (Gaz 30 000 Naqd, Internet 20 000 Karta, Xato 5 000 Karta), 5 000 undone the same day = 50 000
// (Naqd 30 000, Karta 20 000). Xarajat 50 000, Kassa 60 000 - 30 000 = 30 000, Foyda 114 000 - 62 000 - 50 000 = 2 000.
const report = {
  ledger: {
    money: {
      sotuv: '114000', xizmatHaqi: '10000', tanNarx: '62000',
      kirim: { naqd: '60000', karta: '50000', jami: '110000' },
      chiqim: { naqd: '30000', karta: '20000', jami: '50000' },
      xarajat: '50000', kassa: '30000', foyda: '2000',
    },
    outflow: { waiterPayouts: '0' },
  },
  sales: { closedOrders: 2, canceledOrders: 0, grossSales: '114000', discounts: '0', netSales: '114000', debtSales: '24000', serviceCharge: '10000' },
  cashflow: { orderCash: '60000', orderCard: '40000', debtRepaymentsCash: '0', debtRepaymentsCard: '10000', expenseReturns: '0', realCashIn: '110000', cashOut: '50000' },
  expenses: { gross: '55000', byCategory: [{ categoryId: 'c', categoryName: 'Operatsion', amount: '50000' }] },
  checks: {
    salesVsPayments: { billedTotal: '124000' },
    expenses: { recordedExpense: '55000', sameDayReversalAmount: '5000' },
  },
  debtSnapshot: { openedTodayCount: 1, openedTodayAmount: '24000', repaidTodayAmount: '10000', repayments: [{}], outstandingTotal: '14000' },
} as unknown as DailyReport;

const n = (s: string) => Number(s);

describe('pnlTiles', () => {
  it('Sotuv, Tan narx, Xarajat, Foyda from money, with the Foyda note', () => {
    expect(pnlTiles(report.ledger.money)).toEqual([
      { label: 'Sotuv', value: `114${NB}000` },
      { label: 'Tan narx', value: `62${NB}000` },
      { label: 'Xarajat', value: `50${NB}000` },
      { label: 'Foyda', value: `2${NB}000`, note: 'Sotuv − Tan narx − Xarajat' },
    ]);
  });
});

describe('foydaRows', () => {
  it('shows the terms of Foyda so 114 000 - 62 000 - 50 000 = 2 000, with Xizmat haqi apart', () => {
    const rows = foydaRows(report.ledger.money);
    expect(rows.map((r) => [r.label, r.value])).toEqual([
      ['Sotuv', '114000'], ['− Tan narx', '-62000'], ['− Xarajat', '-50000'], ['Foyda', '2000'], ['Xizmat haqi (ofitsiantlarniki)', '10000'],
    ]);
    expect(n(rows[0]!.value) + n(rows[1]!.value) + n(rows[2]!.value)).toBe(n(rows[3]!.value));
  });
});

describe('cashflowView', () => {
  const v = cashflowView(report);
  it('Kirim lines add up to Kirim and Chiqim Naqd + Karta to Chiqim', () => {
    expect(v.kirim.map((r) => r.label)).toEqual([
      "Naqd to'lov", "Karta to'lov", "Nasiya to'lovi (naqd)", "Nasiya to'lovi (karta)", 'Qaytgan avans', 'Kirim',
    ]);
    const lines = v.kirim.slice(0, -1).reduce((s, r) => s + n(r.value), 0);
    expect(lines).toBe(n(v.kirim.at(-1)!.value));
    expect(v.chiqim.map((r) => [r.label, r.value])).toEqual([['Naqd', '30000'], ['Karta', '20000'], ['Chiqim', '50000']]);
    expect(n(v.chiqim[0]!.value) + n(v.chiqim[1]!.value)).toBe(n(v.chiqim[2]!.value));
  });
  it('explains Chiqim in a muted line: 55 000 entered - 5 000 undone the same day = 50 000', () => {
    expect(v.chiqimNote).toBe(`Kiritilgan 55${NB}000, shu kun bekor qilingan 5${NB}000`);
    expect(55000 - 5000).toBe(n(v.chiqim[2]!.value));
  });
  it('Kassa is the signed cash-only figure and Karta has its own strip', () => {
    expect(v.kassa).toEqual({ label: 'Kassa', value: `+30${NB}000`, tone: 'good' });
    expect(v.karta).toBe(`Karta: kirim 50${NB}000 · chiqim 20${NB}000`);
  });
  it('a negative Kassa keeps its ASCII minus', () => {
    const low = { ...report, ledger: { ...report.ledger, money: { ...report.ledger.money, kassa: '-40000' } } } as unknown as DailyReport;
    expect(cashflowView(low).kassa).toEqual({ label: 'Kassa', value: `-40${NB}000`, tone: 'danger' });
  });
});

describe('grandSummaryGroups', () => {
  const groups = grandSummaryGroups(report);
  const byTitle = (t: string) => groups.find((g) => g.title === t)!.rows;
  it('has the six groups in order', () => {
    expect(groups.map((g) => g.title)).toEqual(['Sotuv', 'Kirim', 'Chiqim', 'Nasiya holati', 'Buyurtmalar soni', 'Yakuniy natija']);
  });
  it('Sotuv: Ovqat jami - Chegirma = Sotuv, Xizmat haqi apart, then Chek summasi', () => {
    const r = byTitle('Sotuv');
    expect(r.map((x) => [x.label, x.value])).toEqual([
      ['Ovqat jami', '114000'], ['Chegirma', '0'], ['Sotuv', '114000'], ['Xizmat haqi (ofitsiantlarniki)', '10000'], ['Chek summasi', '124000'],
    ]);
  });
  it('Kirim ends with Kirim, and Nasiyaga sotildi sits after it with its hint', () => {
    const r = byTitle('Kirim');
    expect(r.slice(-2).map((x) => [x.label, x.value, x.hint])).toEqual([
      ['Kirim', '110000', undefined], ['Nasiyaga sotildi', '24000', "Kirim emas: hali to'lanmagan"],
    ]);
  });
  it('Chiqim: the parts, then Chiqim, then Shundan naqd / Shundan karta; Kiritilgan and Bekor qilingan are a muted note, not rows', () => {
    const g = groups.find((x) => x.title === 'Chiqim')!;
    expect(g.rows.map((x) => [x.label, x.value])).toEqual([
      ['  • Operatsion', '50000'], ['Chiqim', '50000'], ['Shundan naqd', '30000'], ['Shundan karta', '20000'],
    ]);
    expect(Number(g.rows[2]!.value) + Number(g.rows[3]!.value)).toBe(Number(g.rows[1]!.value));
    expect(g.note).toBe(`Kiritilgan 55${NB}000, shu kun bekor qilingan 5${NB}000`);
  });
  it('Nasiya holati renames the repaid line; Yakuniy natija ends Foyda then Kassa (cash only)', () => {
    expect(byTitle('Nasiya holati')[1]!.label).toBe("Bugungi nasiya to'lovi");
    expect(byTitle('Yakuniy natija').map((x) => [x.label, x.value])).toEqual([
      ['Sotuv', '114000'], ['− Tan narx', '-62000'], ['− Xarajat', '-50000'], ['Foyda', '2000'], ['Kassa', `+30${NB}000`],
    ]);
  });
});

// The same day with 45 000 paid to waiters (naqd Chiqim, D16): Chiqim 95 000 (Naqd 75 000, Karta 20 000),
// Kassa 60 000 - 75 000 = -15 000. Parts of Chiqim: Operatsion 50 000 + Ofitsiantlarga berildi 45 000 = 95 000;
// the note: Kiritilgan 55 000 - Bekor 5 000 + payouts 45 000 = 95 000.
describe('a payout day', () => {
  const paid = {
    ...report,
    ledger: {
      money: { ...report.ledger.money, chiqim: { naqd: '75000', karta: '20000', jami: '95000' }, kassa: '-15000' },
      outflow: { waiterPayouts: '45000' },
    },
  } as unknown as DailyReport;

  it('Yakuniy hisobot lists Ofitsiantlarga berildi among the parts of Chiqim, before the total, and the parts add up', () => {
    const g = grandSummaryGroups(paid).find((x) => x.title === 'Chiqim')!;
    expect(g.rows.map((x) => [x.label, x.value])).toEqual([
      ['  • Operatsion', '50000'], ['  • Ofitsiantlarga berildi', '45000'], ['Chiqim', '95000'], ['Shundan naqd', '75000'], ['Shundan karta', '20000'],
    ]);
    expect(n(g.rows[0]!.value) + n(g.rows[1]!.value)).toBe(n(g.rows[2]!.value));
    expect(n(g.rows[3]!.value) + n(g.rows[4]!.value)).toBe(n(g.rows[2]!.value));
  });

  it('the muted note names the payouts too: Kiritilgan - Bekor + payouts = Chiqim', () => {
    const note = `Kiritilgan 55${NB}000, shu kun bekor qilingan 5${NB}000, ofitsiantlarga berildi 45${NB}000`;
    expect(cashflowView(paid).chiqimNote).toBe(note);
    expect(grandSummaryGroups(paid).find((x) => x.title === 'Chiqim')!.note).toBe(note);
    expect(expenseSummaryNote(paid)).toBe(note);
    expect(55000 - 5000 + 45000).toBe(n(paid.ledger.money.chiqim.jami));
  });

  it("Chiqimlar' category list carries Ofitsiantlarga berildi, so its rows add up to Chiqim (C1)", () => {
    const rows = expenseCategoryRows(paid);
    expect(rows.map((r) => [r.label, r.value])).toEqual([['Operatsion', `50${NB}000`], ['Ofitsiantlarga berildi', `45${NB}000`]]);
    expect(50000 + 45000).toBe(n(paid.ledger.money.chiqim.jami));
    expect(expenseCategoryRows(report).map((r) => r.label)).toEqual(['Operatsion']);
  });

  it('Kirim va chiqim keeps Naqd + Karta = Chiqim with no row between them', () => {
    expect(cashflowView(paid).chiqim.map((r) => r.label)).toEqual(['Naqd', 'Karta', 'Chiqim']);
  });
});

describe('expenseSummaryRows', () => {
  it('Naqd + Karta = Chiqim (money.chiqim.jami); Kiritilgan and Bekor qilingan (shu kun) are the muted note', () => {
    const rows = expenseSummaryRows(report);
    expect(rows.map((r) => [r.label, r.value])).toEqual([['Naqd', `30${NB}000`], ['Karta', `20${NB}000`], ['Chiqim', `50${NB}000`]]);
    expect(expenseSummaryNote(report)).toBe(`Kiritilgan 55${NB}000, shu kun bekor qilingan 5${NB}000`);
  });
});

describe('paymentLabel', () => {
  it('names the To\'lov column', () => {
    expect([paymentLabel('CASH'), paymentLabel('CARD')]).toEqual(['Naqd', 'Karta']);
  });
});

describe('a quiet day', () => {
  it('prints a zero deduction as 0, never -0', () => {
    const quiet = { ...report, ledger: { ...report.ledger, money: { ...report.ledger.money, tanNarx: '0', xarajat: '0' } }, checks: { ...report.checks, expenses: { ...report.checks.expenses, sameDayReversalAmount: '0' } } } as unknown as DailyReport;
    const all = grandSummaryGroups(quiet).flatMap((g) => g.rows).concat(foydaRows(quiet.ledger.money));
    expect(all.filter((r) => r.value === '-0')).toEqual([]);
  });
});

describe('rowValue', () => {
  it('groups money with spaces, keeps the minus of a deduction, and leaves text alone', () => {
    expect([
      rowValue({ label: 'a', value: '114000' }),
      rowValue({ label: 'b', value: '-62000' }),
      rowValue({ label: 'c', value: '-40000' }),
      rowValue({ label: 'd', value: '12', kind: 'text' }),
    ]).toEqual([`114${NB}000`, `-62${NB}000`, `-40${NB}000`, '12']);
  });
});

// A day with one cancelled bill: closed 60 000 (5 000 off, Xizmat haqi 5 000, Naqd 60 000) + closed 40 000 (Karta 20 000,
// Nasiya 20 000) and a cancelled 30 000 bill. The totals strip is the ledger's figures READ (sales.grossSales,
// sales.discounts, money.sotuv, sales.serviceCharge, cashflow.orderCash/orderCard, sales.debtSales), so the cancelled
// bill's 30 000 is in none of them. By hand: Chegirmadan keyin 95 000 + Xizmat haqi 5 000 = 100 000 = Naqd 60 000 +
// Karta 20 000 + Nasiya 20 000.
describe('ordersTotals', () => {
  const day = {
    ledger: { money: { sotuv: '95000' } },
    sales: { grossSales: '100000', discounts: '5000', debtSales: '20000', serviceCharge: '5000' },
    cashflow: { orderCash: '60000', orderCard: '20000' },
    ordersTable: [
      { status: 'CLOSED', gross: '60000', discount: '5000', net: '55000', service: '5000', cash: '60000', card: '0', debt: '0' },
      { status: 'CANCELED', gross: '30000', discount: '0', net: '30000', service: '3000', cash: '0', card: '0', debt: '0' },
      { status: 'CLOSED', gross: '40000', discount: '0', net: '40000', service: '0', cash: '0', card: '20000', debt: '20000' },
    ],
  } as unknown as DailyReport;

  it('reads the ledger figures, so a cancelled bill is in none of them', () => {
    expect(ordersTotals(day)).toEqual({ gross: '100000', discount: '5000', net: '95000', service: '5000', cash: '60000', card: '20000', debt: '20000' });
  });

  it('the strip adds up as shown: Chegirmadan keyin + Xizmat haqi = Naqd + Karta + Nasiya', () => {
    const t = ordersTotals(day);
    expect(Number(t.net) + Number(t.service)).toBe(Number(t.cash) + Number(t.card) + Number(t.debt));
  });

  it('the closed rows add up to the totals', () => {
    const t = ordersTotals(day);
    const closed = day.ordersTable.filter((r) => r.status === 'CLOSED');
    for (const k of ['gross', 'discount', 'net', 'service', 'cash', 'card', 'debt'] as const) {
      expect(closed.reduce((s, r) => s + Number(r[k]), 0)).toBe(Number(t[k]));
    }
  });

  it('reads the ledger, never sums the rows: a figure that differs from the rows is shown as the ledger has it', () => {
    const drift = { ...day, sales: { ...day.sales, serviceCharge: '7000' } } as unknown as DailyReport;
    expect(ordersTotals(drift).service).toBe('7000');
    expect(day.ordersTable.reduce((s, r) => s + Number(r.service), 0)).toBe(8000); // rows incl. cancelled; neither 7 000 nor 5 000
  });
});

describe('ORDERS_FIGURES: the table shows every figure the strip counts', () => {
  const day = {
    ledger: { money: { sotuv: '95000' } },
    sales: { grossSales: '100000', discounts: '5000', debtSales: '20000', serviceCharge: '5000' },
    cashflow: { orderCash: '60000', orderCard: '20000' },
    ordersTable: [
      { status: 'CLOSED', gross: '60000', discount: '5000', net: '55000', service: '5000', cash: '60000', card: '0', debt: '0' },
      { status: 'CANCELED', gross: '30000', discount: '0', net: '30000', service: '3000', cash: '0', card: '0', debt: '0' },
      { status: 'CLOSED', gross: '40000', discount: '0', net: '40000', service: '0', cash: '0', card: '20000', debt: '20000' },
    ],
  } as unknown as DailyReport;

  it('lists the strip labels in order, Xizmat haqi among them', () => {
    expect(ORDERS_FIGURES.map((f) => f.label)).toEqual(['Ovqat jami', 'Chegirma', 'Chegirmadan keyin', 'Xizmat haqi', 'Naqd', 'Karta', 'Nasiya']);
  });

  it('per column, the sum of the closed rows is the strip figure', () => {
    const t = ordersTotals(day);
    const closed = day.ordersTable.filter((r) => r.status === 'CLOSED');
    for (const f of ORDERS_FIGURES) {
      expect(closed.reduce((s, r) => s + Number(r[f.key]), 0), f.label).toBe(Number(t[f.key]));
    }
  });
});

describe('orderMoneyText', () => {
  it('a cancelled bill shows a dash in every money cell; a closed one its figure', () => {
    expect(orderMoneyText('CANCELED', '30000')).toBe('—');
    expect(orderMoneyText('CANCELED', '0')).toBe('—');
    expect(orderMoneyText('CLOSED', '30000').replace(/\u00a0/g, ' ')).toBe('30 000');
    expect(orderMoneyText('CLOSED', '0')).toBe('0');
  });
});

describe('orderPayLines', () => {
  const nb = (t: string) => t.replace(/\u00a0/g, ' ');
  const lines = (row: Parameters<typeof orderPayLines>[0]) => orderPayLines(row).map((l) => ({ ...l, amount: nb(l.amount) }));

  it('lists all three legs in the order Naqd, Karta, Nasiya, each labelled', () => {
    expect(lines({ status: 'CLOSED', cash: '117000', card: '63000', debt: '176000' })).toEqual([
      { key: 'cash', label: 'Naqd', amount: '117 000' },
      { key: 'card', label: 'Karta', amount: '63 000' },
      { key: 'debt', label: 'Nasiya', amount: '176 000' },
    ]);
  });

  it('lists only the legs that are not 0', () => {
    expect(lines({ status: 'CLOSED', cash: '60000', card: '0', debt: '0' })).toEqual([{ key: 'cash', label: 'Naqd', amount: '60 000' }]);
    expect(lines({ status: 'CLOSED', cash: '0', card: '20000', debt: '20000' }).map((l) => l.key)).toEqual(['card', 'debt']);
  });

  it('a cancelled bill is one dash, whatever the legs hold', () => {
    expect(lines({ status: 'CANCELED', cash: '30000', card: '0', debt: '0' })).toEqual([{ key: 'none', label: '', amount: '—' }]);
  });

  it('a closed bill with no leg at all is one 0', () => {
    expect(lines({ status: 'CLOSED', cash: '0', card: '0', debt: '0' })).toEqual([{ key: 'none', label: '', amount: '0' }]);
  });

  it('the closed rows lines add up to the strip figures Naqd, Karta and Nasiya', () => {
    const rows = [
      { status: 'CLOSED' as const, cash: '60000', card: '0', debt: '0' },
      { status: 'CANCELED' as const, cash: '0', card: '0', debt: '0' },
      { status: 'CLOSED' as const, cash: '0', card: '20000', debt: '20000' },
    ];
    const sum = (key: 'cash' | 'card' | 'debt') =>
      rows.flatMap((r) => orderPayLines(r)).filter((l) => l.key === key).reduce((s, l) => s + Number(l.amount.replace(/\s/g, '')), 0);
    expect([sum('cash'), sum('card'), sum('debt')]).toEqual([60000, 20000, 20000]);
  });
});

describe('orderDiscountText', () => {
  it('shows the Chegirma line only when the discount is not 0 and the bill is closed', () => {
    expect(orderDiscountText({ status: 'CLOSED', discount: '5000' })?.replace(/\u00a0/g, ' ')).toBe('Chegirma: 5 000');
    expect(orderDiscountText({ status: 'CLOSED', discount: '0' })).toBeNull();
    expect(orderDiscountText({ status: 'CANCELED', discount: '5000' })).toBeNull();
  });
});
