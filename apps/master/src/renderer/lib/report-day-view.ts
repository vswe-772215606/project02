import type { DailyReport, DayMoney } from '@/api/reports';
import { formatMoney } from './format';
import { signedKassa } from './day-money-view';

/**
 * Hisobot's day view in the ledger's words (money rules D9, D17). Every figure is read from
 * `report.ledger.money` or a named ledger field; nothing here adds or subtracts money, so the
 * lines add up because the server's do.
 */

export type Tone = 'income' | 'expense' | 'warn' | 'good' | 'danger' | 'muted';

export type RowSpec = {
  label: string;
  /** A server money string, `-` prefixed to show a deduction; or text when `kind` is `text`. */
  value: string;
  kind?: 'money' | 'text';
  emphasis?: 'bold' | 'total' | 'subtotal';
  tone?: Tone;
  hint?: string;
};

export type Group = { title: string; rows: RowSpec[]; highlight?: boolean };

/** A deduction is shown with a minus; a zero stays a plain `0`, never `-0`. */
const minus = (value: string): string => (Number(value) > 0 ? `-${value}` : value);

/** The four lead tiles on top of the day view and the range view. */
export function pnlTiles(money: DayMoney): Array<{ label: string; value: string; note?: string }> {
  return [
    { label: 'Sotuv', value: formatMoney(money.sotuv) },
    { label: 'Tan narx', value: formatMoney(money.tanNarx) },
    { label: 'Xarajat', value: formatMoney(money.xarajat) },
    { label: 'Foyda', value: formatMoney(money.foyda), note: 'Sotuv − Tan narx − Xarajat' },
  ];
}

/** Foyda hisobi: the terms of Foyda, then Xizmat haqi apart from them. */
export function foydaRows(money: DayMoney): RowSpec[] {
  return [
    { label: 'Sotuv', value: money.sotuv },
    { label: '− Tan narx', value: minus(money.tanNarx), tone: 'muted' },
    { label: '− Xarajat', value: minus(money.xarajat), tone: 'muted' },
    { label: 'Foyda', value: money.foyda, emphasis: 'bold', tone: Number(money.foyda) > 0 ? 'good' : Number(money.foyda) < 0 ? 'danger' : undefined },
    { label: 'Xizmat haqi (ofitsiantlarniki)', value: money.xizmatHaqi, tone: 'muted' },
  ];
}

/** The Kirim lines shared by Kirim va chiqim and the Yakuniy hisobot. */
function kirimLines(report: DailyReport): RowSpec[] {
  return [
    { label: 'Naqd sotuv', value: report.cashflow.orderCash },
    { label: 'Karta sotuv', value: report.cashflow.orderCard },
    { label: "Nasiya to'lovi (naqd)", value: report.cashflow.debtRepaymentsCash, tone: 'good' },
    { label: "Nasiya to'lovi (karta)", value: report.cashflow.debtRepaymentsCard, tone: 'good' },
    { label: 'Qaytgan avans', value: report.cashflow.expenseReturns, tone: 'good' },
  ];
}

export type CashflowView = {
  kirim: RowSpec[];
  chiqim: RowSpec[];
  /** `Kiritilgan {gross}, shu kun bekor qilingan {sameDayReversal}`: muted, under Chiqim. */
  chiqimNote: string;
  kassa: { label: string; value: string; tone: 'good' | 'danger' | 'neutral' };
  karta: string;
};

/** Kirim va chiqim: Kirim and Chiqim split Naqd / Karta, then Kassa (cash only) and Karta apart. */
export function cashflowView(report: DailyReport): CashflowView {
  const m = report.ledger.money;
  const kassa = Number(m.kassa);
  return {
    kirim: [...kirimLines(report), { label: 'Kirim', value: m.kirim.jami, emphasis: 'bold' }],
    chiqim: [
      { label: 'Naqd', value: m.chiqim.naqd },
      { label: 'Karta', value: m.chiqim.karta },
      { label: 'Chiqim', value: m.chiqim.jami, emphasis: 'bold' },
    ],
    chiqimNote: `Kiritilgan ${formatMoney(report.expenses.gross)}, shu kun bekor qilingan ${formatMoney(report.checks.expenses.sameDayReversalAmount)}`,
    kassa: { label: 'Kassa', value: signedKassa(m.kassa), tone: kassa > 0 ? 'good' : kassa < 0 ? 'danger' : 'neutral' },
    karta: `Karta: kirim ${formatMoney(m.kirim.karta)} · chiqim ${formatMoney(m.chiqim.karta)}`,
  };
}

/** The Yakuniy hisobot's groups, in the order the day reads: Sotuv, Kirim, Chiqim, Nasiya holati, orders, result. */
export function grandSummaryGroups(report: DailyReport): Group[] {
  const m = report.ledger.money;

  const sotuv: RowSpec[] = [
    { label: 'Ovqat jami', value: report.sales.grossSales, tone: 'income' },
    { label: 'Chegirma', value: minus(report.sales.discounts), tone: 'muted' },
    { label: 'Sotuv', value: m.sotuv, emphasis: 'subtotal' },
    { label: 'Xizmat haqi (ofitsiantlarniki)', value: m.xizmatHaqi, tone: 'muted' },
    { label: 'Chek summasi', value: report.checks.salesVsPayments.billedTotal, emphasis: 'bold' },
  ];

  const kirim: RowSpec[] = [
    ...kirimLines(report),
    { label: 'Kirim', value: m.kirim.jami, emphasis: 'bold' },
    { label: 'Nasiyaga sotildi', value: report.sales.debtSales, tone: 'warn', hint: "Kirim emas: hali to'lanmagan" },
  ];

  const chiqim: RowSpec[] = [
    { label: 'Kiritilgan', value: report.expenses.gross, tone: 'expense' },
    // Same-day reversals only: a prior-day purchase undone today did not return cash today.
    { label: 'Bekor qilingan (shu kun)', value: minus(report.checks.expenses.sameDayReversalAmount), tone: 'muted' },
    { label: 'Naqd', value: m.chiqim.naqd },
    { label: 'Karta', value: m.chiqim.karta },
    { label: 'Chiqim', value: m.chiqim.jami, emphasis: 'bold', tone: 'expense' },
    ...report.expenses.byCategory.map((c) => ({ label: `  • ${c.categoryName}`, value: c.amount, tone: 'muted' as const })),
  ];

  const nasiya: RowSpec[] = [
    { label: 'Bugun ochilgan nasiya', value: report.debtSnapshot.openedTodayAmount, hint: `${report.debtSnapshot.openedTodayCount} ta yangi yozuv`, tone: 'warn' },
    { label: "Bugungi nasiya to'lovi", value: report.debtSnapshot.repaidTodayAmount, hint: `${report.debtSnapshot.repayments.length} ta to'lov`, tone: 'good' },
    { label: "Jami qarz qoldig'i", value: report.debtSnapshot.outstandingTotal, emphasis: 'bold', tone: Number(report.debtSnapshot.outstandingTotal) > 0 ? 'danger' : 'good' },
  ];

  const orders: RowSpec[] = [
    { label: 'Yopilgan buyurtmalar', value: String(report.sales.closedOrders), kind: 'text' },
    { label: 'Bekor qilingan', value: String(report.sales.canceledOrders), kind: 'text', tone: report.sales.canceledOrders > 0 ? 'warn' : 'muted' },
  ];

  const natija: RowSpec[] = [
    { label: 'Sotuv', value: m.sotuv, tone: 'income' },
    { label: '− Tan narx', value: minus(m.tanNarx), tone: 'muted' },
    { label: '− Xarajat', value: minus(m.xarajat), tone: 'muted' },
    { label: 'Foyda', value: m.foyda, emphasis: 'total', tone: Number(m.foyda) >= 0 ? 'good' : 'danger' },
    { label: 'Kassa', value: m.kassa, emphasis: 'total', tone: Number(m.kassa) >= 0 ? 'good' : 'danger' },
  ];

  return [
    { title: 'Sotuv', rows: sotuv },
    { title: 'Kirim', rows: kirim },
    { title: 'Chiqim', rows: chiqim },
    { title: 'Nasiya holati', rows: nasiya },
    { title: 'Buyurtmalar soni', rows: orders },
    { title: 'Yakuniy natija', rows: natija, highlight: true },
  ];
}

/** Chiqimlar' summary rows: what was entered, what was undone the same day, Naqd / Karta, Chiqim. */
export function expenseSummaryRows(report: DailyReport): Array<{ label: string; value: string; bold?: boolean; warn?: boolean; muted?: boolean }> {
  const m = report.ledger.money;
  const undone = report.checks.expenses.sameDayReversalAmount;
  return [
    { label: 'Kiritilgan', value: formatMoney(report.expenses.gross) },
    { label: 'Bekor qilingan (shu kun)', value: formatMoney(undone), warn: Number(undone) > 0, muted: !(Number(undone) > 0) },
    { label: 'Naqd', value: formatMoney(m.chiqim.naqd) },
    { label: 'Karta', value: formatMoney(m.chiqim.karta) },
    { label: 'Chiqim', value: formatMoney(m.chiqim.jami), bold: true },
  ];
}

/** The To'lov column of a Chiqimlar row. */
export function paymentLabel(method: 'CASH' | 'CARD'): string {
  return method === 'CARD' ? 'Karta' : 'Naqd';
}

/** How a RowSpec's value prints: text as given, a `-` prefixed deduction with an ASCII minus, money space-grouped. */
export function rowValue(row: RowSpec): string {
  if (row.kind === 'text') return row.value;
  return row.value.startsWith('-') ? `-${formatMoney(row.value.slice(1))}` : formatMoney(row.value);
}
