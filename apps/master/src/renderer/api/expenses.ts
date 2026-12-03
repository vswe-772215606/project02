import { api } from './client';
import type { ExpenseBody } from '@/lib/expense-form';

export type ExpenseCategory = {
  id: string;
  name: string;
  displayOrder: number;
  isActive: boolean;
};

export type ExpenseReturnRow = {
  id: string;
  amount: string;
  receivedAt: string;
  receivedById: string;
  receivedByName: string;
  note: string | null;
  createdAt: string;
};

export type ExpenseRepayStatus =
  | 'NOT_REPAYABLE'
  | 'PENDING'
  | 'PARTIAL'
  | 'RETURNED'
  | 'WRITTEN_OFF'
  /** An avans that was undone: owed back by nobody. */
  | 'CANCELLED';

/** The search tiles over the matching rows, as the server sent them. */
export type ExpenseSearchTotals = {
  /** Yozuvlar jami: the matching entries' sum. */
  net: string;
  pendingAvans: string;
  reversed: string;
};

export type ExpenseItem = {
  id: string;
  categoryId: string;
  categoryName: string;
  amount: string;
  signedAmount: string;
  paymentMethod: 'CASH' | 'CARD';
  reason: string;
  note: string | null;
  occurredAt: string;
  status: 'ACTIVE' | 'REVERSED' | 'REVERSAL';
  reversedExpenseId: string | null;
  purchaseId: string | null;
  repayable: boolean;
  repayStatus: ExpenseRepayStatus;
  remainingAmount: string | null;
  returnedTotal: string | null;
  writtenOffAt: string | null;
  writtenOffReason: string | null;
  writtenOffById: string | null;
  writtenOffByName: string | null;
  returns: ExpenseReturnRow[];
  createdById: string;
  createdByName: string;
  createdAt: string;
  /** Trading day (05:00 cut-off) the money belongs to. */
  tradingDay: string;
  /** Entered or undone as a correction: on a later trading day than it belongs to, or after a count that already held its moment. */
  isCorrection: boolean;
  /** Undoing this row now needs `correction: true`: an earlier trading day, or before the latest count's closedAt. */
  needsCorrection: boolean;
  isFoodPurchase: boolean;
  /** OPERATING (Xarajat), FOOD_PURCHASE (Mahsulot xaridi) or OWNER_DRAW (Egasi oldi). Absent on an older server. */
  kind?: 'OPERATING' | 'FOOD_PURCHASE' | 'OWNER_DRAW';
  /** The expense a Keldi (stock entry) paid: undoing it takes portions and tan narx back. */
  isKeldi: boolean;
};

export const expensesApi = {
  getCategories: () => api.get<ExpenseCategory[]>('/api/expense-categories'),
  getByDate: (date: string) => api.get<{
    date: string;
    items: ExpenseItem[];
    /** The latest count's closedAt when it falls inside this trading day, else null. */
    countedUntil: string | null;
    totals: {
      gross: string;
      reversal: string;
      net: string;
      cashOut: string;
      cashOutNaqd: string;
      cashOutKarta: string;
      /** Qaytishi kutilayotgan avans: the listed avans still owed back now. */
      pendingAvans: string;
      /** Bekor qilingan: the undo rows of the day. */
      reversedToday: string;
    };
    byCategory: Array<{ categoryId: string; categoryName: string; amount: string }>;
  }>(`/api/expenses?date=${date}`),
  create: (data: ExpenseBody) => api.post<ExpenseItem>('/api/expenses', data),
  reverse: (id: string, note: string, correction?: boolean) =>
    api.post<{ original: ExpenseItem; reversal: ExpenseItem }>(
      `/api/expenses/${id}/reverse`,
      correction ? { note, correction: true } : { note },
    ),
  recordReturn: (
    id: string,
    data: { amount: number; receivedAt?: string; note?: string },
  ) => api.post<ExpenseItem>(`/api/expenses/${id}/returns`, data),
  writeOff: (id: string, reason: string) =>
    api.post<ExpenseItem>(`/api/expenses/${id}/write-off`, { reason }),
  search: (params: {
    q?: string;
    repayable?: boolean;
    openRepayable?: boolean;
    from?: string;
    to?: string;
    limit?: number;
  }) => {
    const qs = new URLSearchParams();
    if (params.q) qs.set('q', params.q);
    if (params.repayable !== undefined) qs.set('repayable', String(params.repayable));
    if (params.openRepayable) qs.set('openRepayable', 'true');
    if (params.from) qs.set('from', params.from);
    if (params.to) qs.set('to', params.to);
    if (params.limit) qs.set('limit', String(params.limit));
    const tail = qs.toString();
    return api.get<{ items: ExpenseItem[]; totals: ExpenseSearchTotals }>(`/api/expenses/search${tail ? '?' + tail : ''}`);
  },
};
