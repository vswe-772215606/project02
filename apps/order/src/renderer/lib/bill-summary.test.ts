import { describe, expect, it } from 'vitest';
import { billSummary } from './bill-summary';

const lines = [
  { price: 45000, quantity: 2, isCanceled: false, menuItemKind: 'FOOD' as const },
  { price: 5000, quantity: 3, isCanceled: false, menuItemKind: 'SERVICE' as const },
  { price: 8000, quantity: 1, isCanceled: true, menuItemKind: 'FOOD' as const },
];

describe('billSummary', () => {
  it('a closed bill shows what was charged, discount included', () => {
    expect(billSummary({ status: 'CLOSED', lines, subtotalSnapshot: 90000, discountAmountSnapshot: 10000, serviceChargeSnapshot: 15000, totalSnapshot: 95000 }))
      .toEqual({ food: 90000, discount: 10000, service: 15000, total: 95000, charged: true });
  });
  it('an open bill adds up its live lines', () => {
    expect(billSummary({ status: 'SENT', lines })).toEqual({ food: 90000, discount: 0, service: 15000, total: 105000, charged: false });
  });
  it('a closed bill with no discount shows 0 for it', () => {
    expect(billSummary({ status: 'CLOSED', lines, subtotalSnapshot: 90000, discountAmountSnapshot: null, serviceChargeSnapshot: 15000, totalSnapshot: 105000 }).discount).toBe(0);
  });
});
