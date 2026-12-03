import { api } from './client';
import { DEFAULT_ORDER_RULES, rulesFromResponse, type OrderRules } from '../lib/sent-order-rules';

export const rulesApi = {
  /** Never rejects: a till without the route, or one that is unreachable, is read as the default. */
  get: (): Promise<OrderRules> =>
    api.get<unknown>('/api/me/rules').then(rulesFromResponse, () => DEFAULT_ORDER_RULES),
};
