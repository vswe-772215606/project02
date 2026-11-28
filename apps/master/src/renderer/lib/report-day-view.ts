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

export type Group = { title: string; rows: RowSpec[]; highlight?: boolean; /** A muted line under the rows. */ note?: string };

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

/**
 * `Kiritilgan {gross}, shu kun bekor qilingan {sameDayReversal}[, ofitsiantlarga berildi {payouts}]`: what
 * was entered, undone and paid to waiters, a note beside Chiqim, never a row of it. Kiritilgan − Bekor +
 * payouts = Chiqim, since a waiter payout is naqd Chiqim (D16); the payout part shows on a payout day only.
 */
const chiqimNote = (report: DailyReport): string => {
  const base = `Kiritilgan ${formatMoney(report.expenses.gross)}, shu kun bekor qilingan ${formatMoney(report.checks.expenses.sameDayReversalAmount)}`;
  const payouts = report.ledger.outflow.waiterPayouts;
  return Number(payouts) !== 0 ? `${base}, ofitsiantlarga berildi ${formatMoney(payouts)}` : base;
};

/** The parts of Chiqim listed above it: the day's expense categories and, on a payout day, Ofitsiantlarga berildi. */
function chiqimBullets(report: DailyReport): RowSpec[] {
  const payouts = report.ledger.outflow.waiterPayouts;
  return [
    ...report.expenses.byCategory.map((c) => ({ label: `  • ${c.categoryName}`, value: c.amount, tone: 'muted' as const })),
    ...(Number(payouts) !== 0 ? [{ label: '  • Ofitsiantlarga berildi', value: payouts, tone: 'muted' as const }] : []),
  ];
}

/** The Kirim lines shared by Kirim va chiqim and the Yakuniy hisobot. */
function kirimLines(report: DailyReport): RowSpec[] {
  return [
    { label: "Naqd to'lov", value: report.cashflow.orderCash },
    { label: "Karta to'lov", value: report.cashflow.orderCard },
    { label: "Nasiya to'lovi (naqd)", value: report.cashflow.debtRepaymentsCash, tone: 'good' },
    { label: "Nasiya to'lovi (karta)", value: report.cashflow.debtRepaymentsCard, tone: 'good' },
    { label: 'Qaytgan avans', value: report.cashflow.expenseReturns, tone: 'good' },
  ];
}

export type CashflowView = {
  kirim: RowSpec[];
  chiqim: RowSpec[];
  /** `Kiritilgan {gross}, shu kun bekor qilingan {sameDayReversal}[, ofitsiantlarga berildi {payouts}]`: muted, under Chiqim. */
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
    chiqimNote: chiqimNote(report),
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

  // The parts, then Chiqim, then the same total split by payment method: the order of the range card and the PDF block.
  const chiqim: RowSpec[] = [
    ...chiqimBullets(report),
    { label: 'Chiqim', value: m.chiqim.jami, emphasis: 'bold', tone: 'expense' },
    { label: 'Shundan naqd', value: m.chiqim.naqd, tone: 'muted' },
    { label: 'Shundan karta', value: m.chiqim.karta, tone: 'muted' },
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
    { label: 'Kassa', value: signedKassa(m.kassa), kind: 'text', emphasis: 'total', tone: Number(m.kassa) >= 0 ? 'good' : 'danger' },
  ];

  return [
    { title: 'Sotuv', rows: sotuv },
    { title: 'Kirim', rows: kirim },
    { title: 'Chiqim', rows: chiqim, note: chiqimNote(report) },
    { title: 'Nasiya holati', rows: nasiya },
    { title: 'Buyurtmalar soni', rows: orders },
    { title: 'Yakuniy natija', rows: natija, highlight: true },
  ];
}

/** Chiqimlar' summary rows: Naqd and Karta, which add up to Chiqim. */
export function expenseSummaryRows(report: DailyReport): Array<{ label: string; value: string; bold?: boolean }> {
  const m = report.ledger.money;
  return [
    { label: 'Naqd', value: formatMoney(m.chiqim.naqd) },
    { label: 'Karta', value: formatMoney(m.chiqim.karta) },
    { label: 'Chiqim', value: formatMoney(m.chiqim.jami), bold: true },
  ];
}

/**
 * Chiqimlar' "Turkumlar bo'yicha" list: the day's expense categories and, on a payout day, Ofitsiantlarga
 * berildi, so the rows are the parts of the Chiqim in the summary beside them (C1).
 */
export function expenseCategoryRows(report: DailyReport): Array<{ key: string; label: string; value: string }> {
  const payouts = report.ledger.outflow.waiterPayouts;
  return [
    ...report.expenses.byCategory.map((c) => ({ key: c.categoryId, label: c.categoryName, value: formatMoney(c.amount) })),
    ...(Number(payouts) !== 0 ? [{ key: 'waiter-payouts', label: 'Ofitsiantlarga berildi', value: formatMoney(payouts) }] : []),
  ];
}

/** The muted note under Chiqimlar' summary: what was entered and what was undone the same day. */
export const expenseSummaryNote = chiqimNote;

/** The To'lov column of a Chiqimlar row. */
export function paymentLabel(method: 'CASH' | 'CARD'): string {
  return method === 'CARD' ? 'Karta' : 'Naqd';
}

/** How a RowSpec's value prints: text as given, a `-` prefixed deduction with an ASCII minus, money space-grouped. */
export function rowValue(row: RowSpec): string {
  if (row.kind === 'text') return row.value;
  return row.value.startsWith('-') ? `-${formatMoney(row.value.slice(1))}` : formatMoney(row.value);
}

/**
 * The totals row under Buyurtmalar ro'yxati: the ledger's figures, read. The table also lists cancelled bills, which
 * are not money, so nothing here is summed from its rows: Ovqat jami `sales.grossSales`, Chegirma `sales.discounts`,
 * Chegirmadan keyin `money.sotuv`, Xizmat haqi `sales.serviceCharge`, Naqd/Karta `cashflow.orderCash/orderCard`, Nasiya `sales.debtSales`.
 */
export function ordersTotals(report: DailyReport): { gross: string; discount: string; net: string; service: string; cash: string; card: string; debt: string } {
  return {
    gross: report.sales.grossSales,
    discount: report.sales.discounts,
    net: report.ledger.money.sotuv,
    service: report.sales.serviceCharge,
    cash: report.cashflow.orderCash,
    card: report.cashflow.orderCard,
    debt: report.sales.debtSales,
  };
}

/**
 * The seven figures of the Buyurtmalar ro'yxati totals strip, in the strip's order. Each is a column of the table (the
 * same label as the strip's), except Chegirma, folded under Ovqat jami as a labelled sub-line, and Naqd/Karta/Nasiya,
 * folded into one To'lov cell (`orderPayLines`), so the table fits its panel: the closed rows of each key add up to the
 * strip's figure of the same name.
 */
export const ORDERS_FIGURES = [
  { key: 'gross', label: 'Ovqat jami' },
  { key: 'discount', label: 'Chegirma', foldedUnder: 'gross' },
  { key: 'net', label: 'Chegirmadan keyin' },
  { key: 'service', label: 'Xizmat haqi' },
  { key: 'cash', label: 'Naqd' },
  { key: 'card', label: 'Karta' },
  { key: 'debt', label: 'Nasiya' },
] as const satisfies ReadonlyArray<{ key: keyof ReturnType<typeof ordersTotals>; label: string; foldedUnder?: string }>;

/**
 * One money cell of a Buyurtmalar ro'yxati row. A cancelled bill is not money (the totals under the table count closed
 * bills only), so every money cell of it is a dash; a closed bill shows its figure.
 */
export function orderMoneyText(status: 'CLOSED' | 'CANCELED', value: string): string {
  return status === 'CANCELED' ? '—' : formatMoney(value);
}

/** One printed line of a Buyurtmalar ro'yxati row's To'lov cell. `none` is the single dash or `0` of a row with no legs. */
export type OrderPayLine = { key: 'cash' | 'card' | 'debt' | 'none'; label: string; amount: string };

/**
 * The To'lov cell of a Buyurtmalar ro'yxati row: only the legs that are not 0, in the order Naqd, Karta, Nasiya, each
 * labelled; the figures are the row's own, read. A cancelled bill is one dash (not money); a closed bill with no
 * leg at all is one `0`. The closed rows' Naqd/Karta/Nasiya lines add up to the totals strip's three figures.
 */
export function orderPayLines(row: { status: 'CLOSED' | 'CANCELED'; cash: string; card: string; debt: string }): OrderPayLine[] {
  if (row.status === 'CANCELED') return [{ key: 'none', label: '', amount: orderMoneyText(row.status, row.cash) }];
  const legs: Array<{ key: 'cash' | 'card' | 'debt'; label: string; value: string }> = [
    { key: 'cash', label: 'Naqd', value: row.cash },
    { key: 'card', label: 'Karta', value: row.card },
    { key: 'debt', label: 'Nasiya', value: row.debt },
  ];
  const lines = legs.filter((l) => Number(l.value) !== 0).map((l) => ({ key: l.key, label: l.label, amount: formatMoney(l.value) }));
  return lines.length > 0 ? lines : [{ key: 'none', label: '', amount: orderMoneyText(row.status, '0') }];
}

/** `Chegirma: 5 000` under Ovqat jami, only when there is a discount: a closed bill with a discount of 0 shows nothing. */
export function orderDiscountText(row: { status: 'CLOSED' | 'CANCELED'; discount: string }): string | null {
  return row.status === 'CANCELED' || Number(row.discount) === 0 ? null : `Chegirma: ${formatMoney(row.discount)}`;
}
