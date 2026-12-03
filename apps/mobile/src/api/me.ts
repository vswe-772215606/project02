import { api } from './client';
import { DEFAULT_ORDER_RULES, rulesFromResponse, type OrderRules } from '../lib/sent-order-rules';

export type TodayStats = {
  date: string;
  userId: string;
  orderCount: number;
  ordersClosed: number;
  ordersCanceled: number;
  foodRevenue: string;
  serviceEarned: string;
  totalBilled: string;
};

export type DayStat = {
  date: string;
  ordersClosed: number;
  serviceEarned: string;
};

export type RangeStats = {
  from: string;
  to: string;
  userId: string;
  days: DayStat[];
  totalOrders: number;
  totalServiceEarned: string;
};

export const meApi = {
  /** Never rejects: a till without the route, or one that is unreachable, is read as the default. */
  rules: (): Promise<OrderRules> =>
    api.get<unknown>('/api/me/rules').then(rulesFromResponse, () => DEFAULT_ORDER_RULES),

  todayStats: (date?: string) => {
    const qs = date ? `?date=${encodeURIComponent(date)}` : '';
    return api.get<TodayStats>(`/api/me/today-stats${qs}`);
  },
  rangeStats: (from: string, to: string) => {
    const qs = `?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`;
    return api.get<RangeStats>(`/api/me/range-stats${qs}`);
  },
};
