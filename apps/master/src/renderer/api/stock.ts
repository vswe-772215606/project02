import { api } from './client';

export type StockItem = {
  id: string;
  name: string;
  categoryId: string;
  categoryName: string;
  price: number;
  stockCount: number | null;
  costPrice: string | null;
  isAvailable: boolean;
  isActive: boolean;
  lastEntryAt: string | null;
};

export type StockEntry = {
  id: string;
  menuItemId: string;
  kind: 'RESTOCK' | 'COUNT';
  qty: number;
  countBefore: number | null;
  countAfter: number;
  paidUzs: string | null;
  unitCost: string | null;
  note: string | null;
  occurredAt: string;
  actorName: string;
  expenseId: string | null;
  undone: boolean;
};

export type MissingCostItem = {
  id: string;
  name: string;
  categoryName: string;
  counted: boolean;
  stockCount: number | null;
  /** The tan narx this dish carried in an earlier version, offered as the box's starting value. Absent on an older server. */
  previousCost?: string | null;
};

export const stockApi = {
  list: () => api.get<StockItem[]>('/api/stock'),
  missingCost: () => api.get<MissingCostItem[]>('/api/stock/missing-cost'),
  entries: (menuItemId: string) => api.get<StockEntry[]>(`/api/stock/${menuItemId}/entries`),
  restock: (menuItemId: string, body: { qty: number; paidUzs?: number | null; setCostFromPaid?: boolean; note?: string }) =>
    api.post<StockEntry>(`/api/stock/${menuItemId}/restock`, body),
  count: (menuItemId: string, body: { countedQty: number; note?: string }) =>
    api.post<StockEntry>(`/api/stock/${menuItemId}/count`, body),
};
