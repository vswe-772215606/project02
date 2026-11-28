import { describe, expect, it } from 'vitest';
import { averageBills, mealSalesTotals, perWaiterTotals } from './report-row-totals';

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

describe('averageBills (K8: the PDF\'s O\'rt. chek, read from the payload)', () => {
  it('is each waiter\'s Sotuv over his bills, whole so\'m, exact', () => {
    expect(averageBills([
      { waiterId: 'w1', orders: 3, revenue: '100000' },
      { waiterId: 'w2', orders: 2, revenue: '9007199254740993' },
      { waiterId: 'w3', orders: 0, revenue: '0' },
    ])).toEqual({ w1: '33333', w2: '4503599627370497', w3: '0' });
  });
  it('rounds half up', () => {
    expect(averageBills([{ waiterId: 'w1', orders: 2, revenue: '45001' }])).toEqual({ w1: '22501' });
  });
});
