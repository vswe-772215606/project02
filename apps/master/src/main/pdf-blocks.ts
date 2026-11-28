import { formatDayMonthTimeUZ, formatUZS } from './server/lib/format';
import type { DayMoney } from './server/lib/day-money';

/**
 * The daily PDF's money blocks in the ledger's words (money rules D17). Pure: every figure is read
 * from the day ledger (`money` first) and formatted with `formatUZS`; nothing is added up here, so
 * the lines of a block add up as printed because the ledger's do.
 */

export type KvRow = { label: string; value: string; bold?: boolean; tone?: 'good' | 'danger' | 'warn' | 'muted' };
export type KvBlock = { title: string; rows: KvRow[] };
/** A signed line of an add-up: the parts' amounts sum to the total printed under them. */
export type SumPart = { label: string; amount: string };
export type SumBlock = KvBlock & { parts: SumPart[] };

/** The structural subset of `reportsService.daily().ledger` the blocks read. */
export type PdfLedger = {
  sales: { gross: string; discount: string; debtSales: string; serviceCharge: string };
  cashflow: { orderCash: string; orderCard: string; debtRepaidCash: string; debtRepaidCard: string; expenseReturns: string };
  outflow: { expenseGross: string; expenseSameDayReversal: string; waiterPayouts: string };
  money: DayMoney;
};

const som = (value: string): string => `${formatUZS(value)} so'm`;
/** A figure shown as taken away: one minus, none at zero, whatever the sign it arrives with. */
const minus = (value: string): string => (Number(value) === 0 ? som(value) : `-${som(value.replace(/^-/, ''))}`);
/**
 * A line of "Sotuv - Tan narx - Xarajat": the operator and the sign are never both printed. A figure that is
 * negative in the ledger (an old cross-day reversal) shows as the ledger has it, with no "- " in front of the label.
 */
const takenAway = (label: string, value: string): KvRow =>
  Number(value) < 0
    ? { label, value: som(value), tone: 'muted' }
    : { label: `- ${label}`, value: minus(value), tone: 'muted' };
const signTone = (value: string): 'good' | 'danger' => (Number(value) >= 0 ? 'good' : 'danger');

/** Sign display only: the same amount with a minus in front; zero stays unsigned. */
const negated = (value: string): string => (Number(value) === 0 ? value : `-${value.replace(/^-/, '')}`);

/** The parts add up to the Chiqim line; the Naqd/Karta lines are that same total split by payment method. */
function chiqimBlock(parts: SumPart[], chiqim: DayMoney['chiqim']): SumBlock {
  return {
    title: 'Chiqim',
    parts,
    rows: [
      ...parts.map((p) => ({ label: p.label, value: som(p.amount), ...(Number(p.amount) < 0 ? { tone: 'muted' as const } : {}) })),
      { label: 'Chiqim', value: som(chiqim.jami), bold: true },
      { label: 'Shundan naqd', value: som(chiqim.naqd), tone: 'muted' as const },
      { label: 'Shundan karta', value: som(chiqim.karta), tone: 'muted' as const },
    ],
  };
}

export function ledgerBlocks(ledger: PdfLedger): { foyda: KvBlock; sotuv: KvBlock; kirim: KvBlock; chiqim: SumBlock; natija: KvBlock } {
  const { money: m, sales, cashflow, outflow } = ledger;
  return {
    foyda: {
      title: 'Foyda hisobi',
      rows: [
        { label: 'Sotuv', value: som(m.sotuv) },
        takenAway('Tan narx', m.tanNarx),
        takenAway('Xarajat', m.xarajat),
        { label: 'Foyda', value: som(m.foyda), bold: true, tone: signTone(m.foyda) },
        { label: 'Xizmat haqi (alohida)', value: som(m.xizmatHaqi), tone: 'muted' },
      ],
    },
    sotuv: {
      title: 'Sotuv',
      rows: [
        { label: 'Ovqat jami', value: som(sales.gross) },
        { label: 'Chegirma', value: minus(sales.discount), tone: 'muted' },
        { label: 'Sotuv', value: som(m.sotuv), bold: true },
        { label: 'Xizmat haqi (ofitsiantlarniki)', value: som(m.xizmatHaqi) },
        { label: 'Nasiyaga sotildi', value: som(sales.debtSales), ...(Number(sales.debtSales) > 0 ? { tone: 'warn' as const } : {}) },
      ],
    },
    kirim: {
      title: 'Kirim',
      rows: [
        { label: "Naqd to'lov", value: som(cashflow.orderCash) },
        { label: "Karta to'lov", value: som(cashflow.orderCard) },
        { label: "Nasiya to'lovi (naqd)", value: som(cashflow.debtRepaidCash) },
        { label: "Nasiya to'lovi (karta)", value: som(cashflow.debtRepaidCard) },
        { label: 'Qaytgan avans', value: som(cashflow.expenseReturns) },
        { label: 'Kirim', value: som(m.kirim.jami), bold: true },
      ],
    },
    chiqim: chiqimBlock(
      [
        { label: 'Kiritilgan', amount: outflow.expenseGross },
        { label: 'Bekor qilingan (shu kun)', amount: negated(outflow.expenseSameDayReversal) },
        // Naqd Chiqim, never Xarajat (D16), on a payout day only: the three parts sum to Chiqim.
        ...(Number(outflow.waiterPayouts) !== 0 ? [{ label: 'Ofitsiantlarga berildi', amount: outflow.waiterPayouts }] : []),
      ],
      m.chiqim,
    ),
    natija: {
      title: 'Yakuniy natija',
      rows: [
        { label: 'FOYDA', value: som(m.foyda), bold: true, tone: signTone(m.foyda) },
        { label: 'KASSA (naqd)', value: som(m.kassa), bold: true, tone: signTone(m.kassa) },
        { label: 'Karta kirim', value: som(m.kirim.karta), tone: 'muted' },
      ],
    },
  };
}

export type DishMeal = { mealName: string; categoryName: string | null; qtyOrdered: number; ordersCount: number; grossSales: string; avgPerOrder: string };
export type DishCell = string | { text: string; bold?: boolean; tone?: 'muted' | 'danger' | 'warn' };
export type DishTable = { title: string; subtitle: string; headers: string[]; rows: DishCell[][]; footer: string[] };

/**
 * The dish table. Its money column is what the dishes were rung up at before the bill's discount,
 * which is the ledger's Ovqat jami (not Sotuv, which is net of discount). The footer is the
 * ledger's Ovqat jami, read, not re-summed. `counts` are quantities, not money.
 */
export function dishTable(meals: DishMeal[], sales: Pick<PdfLedger['sales'], 'gross'>, counts: { qty: number; orders: number }): DishTable {
  return {
    title: "Taomlar bo'yicha sotuv",
    subtitle: 'Har bir taom necha marta va qancha summaga (chegirmadan oldin) sotilgan',
    headers: ['Taom', 'Turkum', 'Miqdor', 'Buyurtmalarda', 'Ovqat jami', "O'rt. 1 buyurtma"],
    rows: meals.map((m) => [
      m.mealName,
      m.categoryName ?? '—',
      `${m.qtyOrdered}`,
      `${m.ordersCount}`,
      { text: formatUZS(m.grossSales), bold: true },
      { text: formatUZS(m.avgPerOrder), tone: 'muted' },
    ]),
    footer: [`JAMI (${meals.length} ta turdagi taom)`, '', `${counts.qty} dona`, `${counts.orders} ta`, formatUZS(sales.gross), ''],
  };
}

export type PdfExpenses = {
  byCategory: Array<{ categoryName: string; amount: string }>;
  net: string;
  items: Array<{ occurredAt: string | Date; categoryName: string; reason: string; createdByName: string; signedAmount: string; status: string }>;
};
export type ExpenseCategoryTable = { headers: string[]; rows: DishCell[][]; footer: string[] };
export type ExpenseItemTable = { title: string; headers: string[]; rows: DishCell[][]; footer: string[] };

/**
 * The Chiqimlar page (C1). The category table lists the parts of the ledger's Chiqim: the day's expense
 * categories (same-day undo netted, as the ledger's cash-out) and, on a payout day, Ofitsiantlarga
 * berildi (naqd Chiqim, never an expense entry); its footer is the ledger's Chiqim, read. The entry list
 * holds expense entries only, so it is `Chiqim yozuvlari` with a `Yozuvlar jami`, never called Chiqim.
 */
export function expenseTables(expenses: PdfExpenses, ledger: Pick<PdfLedger, 'outflow' | 'money'>): { categories: ExpenseCategoryTable; items: ExpenseItemTable } {
  const payouts = ledger.outflow.waiterPayouts;
  return {
    categories: {
      headers: ['Turkum', "Summa (so'm)"],
      rows: [
        ...expenses.byCategory.map((c): DishCell[] => [c.categoryName, { text: formatUZS(c.amount), bold: true }]),
        ...(Number(payouts) !== 0 ? [['Ofitsiantlarga berildi', { text: formatUZS(payouts), bold: true }] as DishCell[]] : []),
      ],
      footer: ['Chiqim', formatUZS(ledger.money.chiqim.jami)],
    },
    items: {
      title: 'Chiqim yozuvlari',
      headers: ['Vaqti', 'Turkum', 'Sabab', 'Kim kiritdi', "Summa (so'm)"],
      rows: expenses.items.map((it): DishCell[] => [
        formatDayMonthTimeUZ(typeof it.occurredAt === 'string' ? new Date(it.occurredAt) : it.occurredAt),
        it.categoryName,
        it.reason,
        it.createdByName,
        { text: formatUZS(it.signedAmount), bold: true, ...(it.status === 'REVERSAL' ? { tone: 'danger' as const } : {}) },
      ]),
      footer: ['Yozuvlar jami', '', '', '', formatUZS(expenses.net)],
    },
  };
}

export type PdfOrderRow = {
  at: string; orderNumber: string; tableName: string | null; waiterName: string; status: string;
  gross: string; net: string; service: string; cash: string; card: string; debt: string;
};
export type OrdersTable = { subtitle: string; headers: string[]; rows: DishCell[][]; footer: string[] };

/** Order and debt status words, the one place they are spelled (pdf-report.ts reads them too). */
export const STATUS_LABEL_UZ: Record<string, string> = {
  // Order statuses (DRAFT and SENT are not on the register but must not print as tokens).
  DRAFT: 'Qoralama',
  SENT: 'Yuborilgan',
  CLOSED: 'Yopilgan',
  CANCELED: 'Bekor',
  // Debt statuses.
  OPEN: 'Ochiq',
  PARTIAL: 'Qisman',
  PAID: 'Yopilgan',
  WRITTEN_OFF: 'Hisobdan chiqarildi',
};

/**
 * The relative column widths of the orders table (Vaqti, #, Stol, Ofitsiant, Holat, then the six money columns), sized so
 * every header fits its column at the header's size (see the header test), Vaqti holds `dd.mm hh:mm`, and a money column
 * a 7-digit figure. They add up to the 523 pt of an A4 page with 36 pt margins.
 */
export const ORDERS_COLUMN_WEIGHTS = [53, 30, 46, 50, 42, 52, 56, 56, 46, 46, 46] as const;

/**
 * The orders register (C2). Every bill of the day is listed, but only the CLOSED bills are money: a
 * cancelled row prints `—` in its money cells, and the footer is the ledger's figures READ, not added up:
 * Ovqat jami `sales.gross`, Chegirmadan keyin `money.sotuv`, Xizmat haqi `sales.serviceCharge`, Naqd/Karta `cashflow.orderCash/orderCard`,
 * Nasiya `sales.debtSales`. The bill's debt column is its nasiya leg: `Nasiya`, as on screen.
 */
export function ordersTable(orders: PdfOrderRow[], ledger: Pick<PdfLedger, 'sales' | 'cashflow' | 'money'>): OrdersTable {
  const closed = orders.filter((o) => o.status === 'CLOSED');
  const money = (value: string, cancelled: boolean, extra?: Partial<Exclude<DishCell, string>>): DishCell =>
    cancelled ? { text: '—', tone: 'muted' } : extra ? { text: formatUZS(value), ...extra } : formatUZS(value);
  return {
    subtitle: 'Jami — faqat yopilgan buyurtmalar',
    headers: ['Vaqti', '#', 'Stol', 'Ofitsiant', 'Holat', ...PDF_TEXT.ordersMoney, 'Xizmat haqi', 'Naqd', 'Karta', 'Nasiya'],
    rows: orders.map((o): DishCell[] => {
      const cx = o.status === 'CANCELED';
      return [
        formatDayMonthTimeUZ(new Date(o.at)),
        o.orderNumber,
        o.tableName ?? 'Olib ketish',
        o.waiterName,
        STATUS_LABEL_UZ[o.status] ?? o.status,
        money(o.gross, cx),
        money(o.net, cx, { bold: true }),
        money(o.service, cx),
        money(o.cash, cx),
        money(o.card, cx),
        money(o.debt, cx, Number(o.debt) > 0 ? { tone: 'warn' } : undefined),
      ];
    }),
    footer: [
      'JAMI', `${closed.length} ta`, '', '', '',
      formatUZS(ledger.sales.gross), formatUZS(ledger.money.sotuv), formatUZS(ledger.sales.serviceCharge),
      formatUZS(ledger.cashflow.orderCash), formatUZS(ledger.cashflow.orderCard), formatUZS(ledger.sales.debtSales),
    ],
  };
}

/**
 * Fixed PDF wording that is not a money block. Each money column says what it holds: Ovqat jami
 * is food before the bill's discount, Sotuv is food net of discount, 'Chegirmadan keyin' is a
 * single order's food net of discount (the orders table also lists canceled orders, so its column
 * is not the day's Sotuv; its footer totals the closed bills only).
 */
export const PDF_TEXT = {
  // 'Cheg. keyin' is the screen's 'Chegirmadan keyin' shortened for the PDF only: the full words do not fit a column of this table.
  ordersMoney: ['Ovqat jami', 'Cheg. keyin'],
  waiterMoney: 'Sotuv',
  expenseList: 'Chiqim yozuvlari',
  moneySubtitle: "Kirim va Chiqim: naqd va karta birga. Kassa (faqat naqd) — Yakuniy natija blokida.",
} as const;

export type PdfDebtRow = {
  openedAt: string; orderNumber: string; debtorName: string; debtorPhone: string | null;
  originalAmount: string; repaidToday: string; totalRepaid: string; remainingAmount: string;
  status: string; writtenOffAmount: string; writtenOffAtWriteOff?: string; lossNow?: string;
};
export type DebtCell = string | { text: string; bold?: boolean; tone?: 'muted' | 'danger' | 'warn' | 'good' };
export type DebtTable = { headers: string[]; rows: DebtCell[][]; footer: string[]; notes: string[] };

/**
 * The Nasiya table. The footer is READ, never summed here: Nasiya `debtLedgerTotals.original` and Jami qaytgan
 * `debtLedgerTotals.totalRepaid` (the server sums them beside the rows), Bugun qaytgan `debt.repaidTodayAmount` and Qoldiq
 * `debt.outstandingAsOfEod` from the ledger. A written-off debt's figures are
 * labelled and printed under the table: `hisobdan chiqarilgan` (what the write-off took off, as Qarzlar shows),
 * `kun oxirida` (still unpaid at the day's end, when it differs) and `zarar hozir` (the loss now, write-off day).
 */
export function debtTable(
  rows: PdfDebtRow[],
  ledgerDebt: { repaidTodayAmount: string; outstandingAsOfEod: string },
  totals: { original: string; totalRepaid: string },
): DebtTable {
  return {
    headers: ['Ochilgan', '#', 'Mijoz', 'Nasiya', 'Bugun qaytgan', 'Jami qaytgan', 'Qoldiq', 'Holat'],
    rows: rows.map((d): DebtCell[] => [
      formatDayMonthTimeUZ(new Date(d.openedAt)),
      d.orderNumber,
      d.debtorPhone ? `${d.debtorName} (${d.debtorPhone})` : d.debtorName,
      formatUZS(d.originalAmount),
      { text: formatUZS(d.repaidToday), tone: Number(d.repaidToday) > 0 ? 'good' : 'muted' },
      formatUZS(d.totalRepaid),
      { text: formatUZS(d.remainingAmount), tone: Number(d.remainingAmount) > 0 ? 'danger' : undefined, bold: true } as DebtCell,
      STATUS_LABEL_UZ[d.status] ?? d.status,
    ]),
    footer: [
      `JAMI (${rows.length})`, '', '', formatUZS(totals.original), formatUZS(ledgerDebt.repaidTodayAmount),
      formatUZS(totals.totalRepaid), formatUZS(ledgerDebt.outstandingAsOfEod), '',
    ],
    notes: rows
      .filter((d) => d.status === 'WRITTEN_OFF')
      .map((d) => {
        const parts = [`hisobdan chiqarilgan: ${som(d.writtenOffAtWriteOff ?? d.writtenOffAmount)}`];
        // Same words as Hisobot's screen: when the loss now is the day's end figure, only `zarar hozir` says it.
        const sameAsLoss = d.lossNow !== undefined && Number(d.lossNow) === Number(d.writtenOffAmount);
        if (d.writtenOffAtWriteOff !== undefined && !sameAsLoss) parts.push(`kun oxirida: ${som(d.writtenOffAmount)}`);
        if (d.lossNow !== undefined) parts.push(`zarar hozir: ${som(d.lossNow)}`);
        return `${d.debtorName}: ${parts.join(' · ')}`;
      }),
  };
}
