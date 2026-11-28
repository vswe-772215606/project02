import type { MonthlyDayRow, MonthlyReport, SummaryReport } from '@/api/reports';
import { formatMoney } from './format';
import { signedKassa } from './day-money-view';
import type { RowSpec } from './report-day-view';

/**
 * Hisobot's month and range views in the ledger's words (money rules D9, D17). Every figure is
 * read from `money` (the month's rows and totals, the range) or a named ledger field; nothing
 * here adds or subtracts money, so each line adds up because the server's do.
 */

export type MonthTile = { label: string; value: string; hint?: string; tone?: 'good' | 'danger' | 'warning' | 'neutral' };

/** The month's eight tiles. */
export function monthlyTiles(report: MonthlyReport): MonthTile[] {
  const t = report.totals;
  const m = t.money;
  return [
    { label: 'Kirim', value: formatMoney(m.kirim.jami), hint: `Naqd ${formatMoney(m.kirim.naqd)} · Karta ${formatMoney(m.kirim.karta)}` },
    { label: 'Sotuv', value: formatMoney(m.sotuv), hint: 'Chegirmadan keyin' },
    { label: 'Xizmat haqi', value: formatMoney(m.xizmatHaqi), hint: 'Ofitsiantlarniki', tone: Number(m.xizmatHaqi) > 0 ? 'good' : 'neutral' },
    { label: 'Chiqim', value: formatMoney(m.chiqim.jami), hint: `Naqd ${formatMoney(m.chiqim.naqd)} · Karta ${formatMoney(m.chiqim.karta)}`, tone: 'warning' },
    { label: 'Foyda', value: formatMoney(m.foyda), hint: 'Sotuv − Tan narx − Xarajat', tone: Number(m.foyda) >= 0 ? 'good' : 'danger' },
    { label: 'Kassa', value: signedKassa(m.kassa), hint: 'Faqat naqd', tone: Number(m.kassa) >= 0 ? 'good' : 'danger' },
    { label: "Qarz qoldig'i", value: formatMoney(t.outstandingDebtEndOfMonth), hint: 'Oy oxiriga', tone: Number(t.outstandingDebtEndOfMonth) > 0 ? 'danger' : 'good' },
    { label: 'Buyurtmalar', value: `${t.closedOrders} ta`, hint: `${t.canceledOrders} bekor` },
  ];
}

/** The month table's column heads, in order. */
export const MONTH_TABLE_HEAD = ['Sana', 'Buyurtmalar', 'Sotuv', 'Tan narx', 'Xarajat', 'Foyda', 'Chiqim', 'Kassa', "Qarz qoldig'i"] as const;

/** One day's row of the month table, every figure read from the row's `money`. */
export function monthlyRowCells(row: MonthlyDayRow) {
  const m = row.money;
  return {
    sotuv: formatMoney(m.sotuv),
    tanNarx: formatMoney(m.tanNarx),
    xarajat: formatMoney(m.xarajat),
    foyda: formatMoney(m.foyda),
    foydaSign: Number(m.foyda) >= 0 ? ('good' as const) : ('danger' as const),
    chiqim: formatMoney(m.chiqim.jami),
    kassa: signedKassa(m.kassa),
    kassaSign: Number(m.kassa) >= 0 ? ('good' as const) : ('danger' as const),
  };
}

/**
 * The month's totals row, shaped like a day row so the same cells print it. Every figure is
 * `monthly.totals.money` as the server sent it (the sum of the days), never re-added here.
 */
export function monthlyTotalsRow(report: MonthlyReport): MonthlyDayRow {
  const t = report.totals;
  return {
    date: 'Jami',
    sales: { closedOrders: t.closedOrders },
    debtSnapshot: { outstandingTotal: t.outstandingDebtEndOfMonth },
    money: t.money,
  } as unknown as MonthlyDayRow;
}

/** The range's Foyda card: Ovqat jami, − Chegirma, Sotuv, − Tan narx, − Xarajat, Foyda. */
export function rangeFoydaRows(report: SummaryReport): RowSpec[] {
  const m = report.money;
  const deduct = (v: string) => (Number(v) > 0 ? `-${v}` : v);
  return [
    { label: 'Ovqat jami', value: report.pnl.grossRevenue, tone: 'income' },
    { label: '− Chegirma', value: deduct(report.pnl.discount), tone: 'muted' },
    { label: 'Sotuv', value: m.sotuv, emphasis: 'subtotal' },
    { label: '− Tan narx', value: deduct(m.tanNarx), tone: 'muted' },
    { label: '− Xarajat', value: deduct(m.xarajat), tone: 'muted' },
    { label: 'Foyda', value: m.foyda, emphasis: 'total', tone: Number(m.foyda) >= 0 ? 'good' : 'danger' },
  ];
}

export type RangeCashView = {
  kirim: RowSpec[];
  /** The parts of Chiqim (same-rule categories, then Ofitsiantlarga berildi), Chiqim, then its Shundan naqd / Shundan karta split. */
  chiqim: RowSpec[];
  kassa: { label: string; value: string; tone: 'good' | 'danger' | 'neutral' };
  karta: string;
};

/** Kirim va chiqim for a range. Kassa is the cash alone; Karta is its own muted line. */
export function rangeCashView(report: SummaryReport): RangeCashView {
  const m = report.money;
  const kassa = Number(m.kassa);
  return {
    kirim: [
      { label: 'Naqd sotuv', value: report.incomes.salesByPaymentMethod.cash },
      { label: 'Karta sotuv', value: report.incomes.salesByPaymentMethod.card },
      { label: "Nasiya to'lovi", value: report.cash.debtRepaid },
      { label: 'Qaytgan avans', value: report.cash.expenseReturns },
      { label: 'Kirim', value: m.kirim.jami, emphasis: 'bold' },
    ],
    chiqim: [
      ...report.chiqimByCategory.map((c) => ({ label: c.categoryName, value: c.amount, tone: 'muted' as const })),
      ...(Number(report.waiterPayouts) !== 0 ? [{ label: 'Ofitsiantlarga berildi', value: report.waiterPayouts, tone: 'muted' as const }] : []),
      { label: 'Chiqim', value: m.chiqim.jami, emphasis: 'bold' },
      { label: 'Shundan naqd', value: m.chiqim.naqd, tone: 'muted' },
      { label: 'Shundan karta', value: m.chiqim.karta, tone: 'muted' },
    ],
    kassa: { label: 'Kassa', value: signedKassa(m.kassa), tone: kassa > 0 ? 'good' : kassa < 0 ? 'danger' : 'neutral' },
    karta: `Karta: kirim ${formatMoney(m.kirim.karta)} · chiqim ${formatMoney(m.chiqim.karta)}`,
  };
}
