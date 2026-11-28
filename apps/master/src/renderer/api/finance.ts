import { api } from './client';
import type { DailyLedger, DayMoney } from './reports';

export type { DailyLedger, DayMoney };

export type FinanceDaily = {
  date: string;
  /** The day in the ledger's words (money rules §3.9). Every figure on Bugun and Kunlik moliya is read from here. */
  money: DayMoney;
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
    // Cash that actually left the till today (drives "Jami ketgan" + drawer).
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
    repayStatus: 'NOT_REPAYABLE' | 'PENDING' | 'PARTIAL' | 'RETURNED' | 'WRITTEN_OFF';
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
    cogs: string;
    profit: string;
  };
  operatingExpenses: Array<{
    id: string;
    occurredAt: string;
    reason: string;
    amount: string;
    categoryName: string;
    repayable: boolean;
    repayStatus: 'NOT_REPAYABLE' | 'PENDING' | 'PARTIAL' | 'RETURNED' | 'WRITTEN_OFF';
    status: 'ACTIVE' | 'REVERSED' | 'REVERSAL';
    paymentMethod: 'CASH' | 'CARD';
  }>;
  operatingExpensesTotal: {
    count: number;
    gross: string;
    operating: string;
  };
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
  createdById: string;
  createdByName: string;
};

/** Each waiter's month (money rules D25): Ishlagan, Berilgan, and Qoldiq (all time since `since`). */
export type WaiterPayMonth = {
  month: string;
  since: string;
  waiters: Array<{
    waiterId: string;
    waiterName: string;
    isActive: boolean;
    orderCount: number;
    earned: string;
    paid: string;
    owed: string;
    payouts: WaiterPayout[];
  }>;
  totals: { orderCount: number; earned: string; paid: string; owed: string };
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
  waiterPay: (month?: string) => api.get<WaiterPayMonth>(`/api/finance/waiter-pay${month ? `?month=${month}` : ''}`),
  /** `amount` is signed so'm: negative takes cash back. */
  recordPayout: (body: { waiterId: string; amount: number; note?: string }) =>
    api.post<WaiterPayout>('/api/finance/waiter-payouts', body),
};
