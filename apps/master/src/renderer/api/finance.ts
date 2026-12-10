import { api } from './client';
import type { DailyLedger, DayMoney } from './reports';

export type { DailyLedger, DayMoney };

/** A nasiya or an avans written off on the day: a loss of that day (money rules D14). */
export type WriteOffRow = {
  kind: 'NASIYA' | 'AVANS';
  id: string;
  /** The debtor, or what the avans was for. */
  name: string;
  reason: string;
  /** The loss as it stands: what the day's Xarajat counts. */
  amount: string;
  /** What the write-off held at the day's end; present only when a later payment made it differ from `amount`. */
  writtenOffAmount?: string;
  writtenOffAt: string;
  writtenOffByName: string | null;
};

export type FinanceDaily = {
  date: string;
  /** The day in the ledger's words (money rules §3.9). Every figure on Bugun and Kunlik moliya is read from here. */
  money: DayMoney;
  /** Dishes with no tan narx right now (a to-do, whatever day is shown): their sales are counted at zero cost. */
  missingCostCount: number;
  /**
   * Every Mahsulot xaridi of the day, Keldi payments and form entries alike. `counted` is a row's share of
   * `total` (a same-day undo is its negative, a cross-day one 0), so the rows add up to `total`; `naqd` is the
   * drawer's Mahsulot xaridi row and `karta` the rest.
   */
  foodPurchases: {
    items: Array<{
      id: string;
      occurredAt: string;
      reason: string;
      amount: string;
      counted: string;
      status: 'ACTIVE' | 'REVERSED' | 'REVERSAL';
      paymentMethod: 'CASH' | 'CARD';
      reversedExpenseId: string | null;
    }>;
    total: string;
    naqd: string;
    karta: string;
  };
  /** The Xizmat haqi rows, which are not in the dish tables (food only, D17). */
  serviceLine: { qty: number; amount: string };
  sales: {
    closedOrders: number;
    grossSales: string;
    discounts: string;
    netFood: string;
    serviceCharge: string;
    billedTotal: string;
  };
  cashflow: {
    cashIn: string;
    cardIn: string;
    debtOpened: string;
    debtRepaidCash: string;
    debtRepaidCard: string;
    expenseReturns: string;
    totalIn: string;
  };
  outflow: {
    purchasesTotal: string;
    purchasesCount: number;
    expensesGross: string;
    expensesReversal: string;
    expensesSameDayReversal: string;
    expensesNet: string;
    operatingExpense: string;
    pendingRepayable: string;
    /** Naqd Chiqim from ingredient-category rows (Mahsulot xaridi), net of a same-day undo; with `cashOutNaqdOther` it is `money.chiqim.naqd`. */
    cashOutNaqdIngredient: string;
    cashOutNaqdOther: string;
    /** Naqd "Egasi oldi" (cash the owner took). Ingredient + owner + other + waiter payouts = `money.chiqim.naqd`. Absent on an older server. */
    cashOutNaqdOwner?: string;
    // Cash that actually left the till today (Chiqim; its naqd part drives Kassa).
    cashOut: string;
    totalOut: string;
  };
  drawer: {
    // Kassa: cash only (naqd Kirim − naqd Chiqim). Same as money.kassa.
    movement: string;
    outstandingDebts: string;
  };
  purchases: Array<{
    id: string;
    occurredAt: string;
    ingredientName: string;
    quantityBuyUnit: string;
    buyUnit: string;
    totalCostUzs: string;
    supplierNote: string | null;
  }>;
  expensesItems: Array<{
    id: string;
    occurredAt: string;
    reason: string;
    amount: string;
    categoryName: string;
    repayable: boolean;
    repayStatus: 'NOT_REPAYABLE' | 'PENDING' | 'PARTIAL' | 'RETURNED' | 'WRITTEN_OFF' | 'CANCELLED';
    purchaseId: string | null;
    status: 'ACTIVE' | 'REVERSED' | 'REVERSAL';
    paymentMethod: 'CASH' | 'CARD';
  }>;
  closedOrders: Array<{
    id: string;
    closedAt: string | null;
    waiterName: string;
    tableName: string | null;
    billedTotal: string;
  }>;

  // ─── P&L view (kunlik foyda) ─────────────────────────────────────────
  mealSales: Array<{
    menuItemId: string;
    menuItemName: string;
    categoryId: string;
    categoryName: string;
    isService: boolean;
    qty: number;
    revenue: string;
    cogs: string;
    profit: string;
  }>;
  mealSalesByCategory: Array<{
    categoryId: string;
    categoryName: string;
    qty: number;
    revenue: string;
    cogs: string;
    profit: string;
  }>;
  mealSalesTotal: {
    qty: number;
    revenue: string;
    /** The day's one Tan narx, `money.tanNarx`. */
    cogs: string;
    profit: string;
    /** Yaxlitlash farqi: Jami less the dish rows, per column; null when the rows add up to Jami. */
    rounding: { cogs: string; profit: string } | null;
  };
  operatingExpenses: Array<{
    id: string;
    occurredAt: string;
    reason: string;
    amount: string;
    categoryName: string;
    repayable: boolean;
    repayStatus: 'NOT_REPAYABLE' | 'PENDING' | 'PARTIAL' | 'RETURNED' | 'WRITTEN_OFF' | 'CANCELLED';
    status: 'ACTIVE' | 'REVERSED' | 'REVERSAL';
    paymentMethod: 'CASH' | 'CARD';
    /** The row an undo row takes back. */
    reversedExpenseId: string | null;
    /** What this row contributes to Xarajat (the server's per-row rule; 0 for an avans, -amount for an undo of an ordinary expense). */
    operating: string;
    /** The row is an avans, or the undo of one: it is Chiqim, never Xarajat. */
    isAvans: boolean;
    /** An avans row's share of the Avans block (what it counts: full, or 0 when undone the same day / an undo row); null for any other row. */
    counted: string | null;
    /** What the server says the row is; the screen only maps it to words. */
    kind: 'ACTIVE' | 'CANCELLED_SAME_DAY' | 'UNDONE_LATER' | 'EARLIER_DAY_UNDO';
    /** The undo row of a row given the same day: folded into that row, not listed. */
    folded: boolean;
  }>;
  /** The Avans block's total, each avans at what it counts (0 when undone the same day). */
  avansTotal: string;
  operatingExpensesTotal: {
    count: number;
    gross: string;
    operating: string;
  };
  /**
   * The day's write-off losses, one row each: the same rows (and amounts) the ledger counts into
   * `money.xarajat` (write-off.service lossesForRange). `operating` of the expense rows plus these
   * amounts is Xarajat.
   */
  writeOffs: WriteOffRow[];
  ingredientPurchases: Array<{
    id: string;
    occurredAt: string;
    ingredientName: string;
    quantityBuyUnit: string;
    buyUnit: string;
    totalCostUzs: string;
    supplierNote: string | null;
  }>;
  ingredientPurchasesTotal: {
    count: number;
    amount: string;
  };
  debtToday: {
    openedCount: number;
    openedAmount: string;
    collectedCount: number;
    collectedAmount: string;
    lifetimeOutstanding: string;
  };
  pnl: {
    revenue: string;
    cogs: string;
    operatingExpense: string;
    profit: string;
  };
  // Canonical ledger — single source of truth for daily numbers (PRD 13).
  // Prefer reading from here in new components.
  ledger: DailyLedger;
};

export type ServiceChargeMatrix = {
  from: string;
  to: string;
  days: number;
  dayLabels: Array<{
    key: string;        // YYYY-MM-DD
    day: number;        // 1..31
    month: number;      // 1..12
    weekday: number;    // 0=Sun..6=Sat
    isMonthStart: boolean;
  }>;
  waiters: Array<{
    waiterId: string;
    waiterName: string;
    daily: string[];
    total: string;
    orderCount: number;
  }>;
  dayTotals: string[];
  grandTotal: string;
};

export type WaiterPayout = {
  id: string;
  waiterId: string;
  waiterName: string;
  /** Signed so'm: negative is cash taken back. */
  amount: string;
  note: string | null;
  paidAt: string;
  /** The days it pays for (inclusive trading-day keys); null when it names none and belongs to the day it was paid. */
  periodFrom: string | null;
  periodTo: string | null;
  createdById: string;
  createdByName: string;
};

/** An inclusive range of trading-day keys ("YYYY-MM-DD"). */
export type PayRange = { from: string; to: string };

/**
 * Each waiter's range of days (money rules D25): Ishlagan and Berilgan for the range, `due` (what
 * is left of the range) and Qoldiq (all time since `since`). Berilgan counts a payout on the last
 * day of the period it pays for, or on the day it was paid when it names none.
 */
export type WaiterPay = {
  from: string;
  to: string;
  /** "YYYY-MM" when the server was asked for a month (or for nothing: the current one), else null. */
  month: string | null;
  since: string;
  waiters: Array<{
    waiterId: string;
    waiterName: string;
    isActive: boolean;
    orderCount: number;
    earned: string;
    paid: string;
    /** Earned in the range minus paid for it; negative when more was given. */
    due: string;
    owed: string;
    payouts: WaiterPayout[];
    /** Payouts for a period that shares days with the range but ends after it: not in `paid`. */
    overlaps: WaiterPayout[];
  }>;
  totals: { orderCount: number; earned: string; paid: string; due: string; owed: string };
};

export const financeApi = {
  daily: (date?: string) =>
    api.get<FinanceDaily>(`/api/finance/daily${date ? `?date=${date}` : ''}`),
  serviceChargeMatrix: (params?: { from?: string; to?: string; month?: string }) => {
    const q = new URLSearchParams();
    if (params?.from) q.set('from', params.from);
    if (params?.to) q.set('to', params.to);
    if (params?.month && !params.from && !params.to) q.set('month', params.month);
    const qs = q.toString();
    return api.get<ServiceChargeMatrix>(`/api/finance/service-charge${qs ? '?' + qs : ''}`);
  },
  /** A range of days, or without one the current trading month. */
  waiterPay: (range?: PayRange) =>
    api.get<WaiterPay>(`/api/finance/waiter-pay${range ? `?from=${range.from}&to=${range.to}` : ''}`),
  /** `amount` is signed so'm: negative takes cash back. `periodFrom`/`periodTo` are the days it pays for. */
  recordPayout: (body: { waiterId: string; amount: number; note?: string; periodFrom?: string; periodTo?: string }) =>
    api.post<WaiterPayout>('/api/finance/waiter-payouts', body),
};
