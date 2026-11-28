import { describe, expect, it } from 'vitest';
import { mealSalesTotals, perWaiterTotals } from './report-row-totals';

describe('perWaiterTotals', () => {
  it('adds orders, sales and service exactly', () => {
    const totals = perWaiterTotals([
      { orders: 2, revenue: '120000', serviceEarned: '12000' },
      { orders: 1, revenue: '35500', serviceEarned: '3550' },
    ]);
    expect(totals).toEqual({ orders: 3, revenue: '155500', serviceEarned: '15550' });
  });

  it('is zero for no rows', () => {
    expect(perWaiterTotals([])).toEqual({ orders: 0, revenue: '0', serviceEarned: '0' });
  });

  it('does not lose precision past 2^53', () => {
    const totals = perWaiterTotals([
      { orders: 1, revenue: '9007199254740993', serviceEarned: '0' },
      { orders: 1, revenue: '1', serviceEarned: '0' },
    ]);
    expect(totals.revenue).toBe('9007199254740994');
  });
});

describe('mealSalesTotals', () => {
  it('adds quantity, order count and food total exactly', () => {
    const totals = mealSalesTotals([
      { qtyOrdered: 3, ordersCount: 2, grossSales: '45000' },
      { qtyOrdered: 1, ordersCount: 1, grossSales: '12500' },
    ]);
    expect(totals).toEqual({ qty: 4, ordersCount: 3, gross: '57500' });
  });

  it('is zero for no rows', () => {
    expect(mealSalesTotals([])).toEqual({ qty: 0, ordersCount: 0, gross: '0' });
  });
});
