import { describe, expect, it } from 'vitest';
import { averageBills, mealSalesTotals, perWaiterTotals, tanNarxTableTotals } from './report-row-totals';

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

describe('tanNarxTableTotals: a dish table Jami prints the one Tan narx', () => {
  it('the .5 case: a dish row rounds 25 000.5 to 25 001; Jami says money.tanNarx 25 000 and the gap is its own row', () => {
    expect(tanNarxTableTotals([{ revenue: '45000', cogs: '25001', profit: '20000' }], '25000')).toEqual({
      revenue: '45000', cogs: '25000', profit: '20000', rounding: { cogs: '-1', profit: '0' },
    });
  });

  it('two .5 dishes: rows 25 001 + 4 001 against a Tan narx of 29 001 (25 000.5 + 4 000.5 = 29 001)', () => {
    const t = tanNarxTableTotals([
      { revenue: '45000', cogs: '25001', profit: '20000' },
      { revenue: '8000', cogs: '4001', profit: '4000' },
    ], '29001');
    expect(t).toEqual({ revenue: '53000', cogs: '29001', profit: '23999', rounding: { cogs: '-1', profit: '-1' } });
  });

  it('no gap: no rounding row, and the rows add up to Jami column by column', () => {
    const rows = [{ revenue: '90000', cogs: '50000', profit: '40000' }, { revenue: '24000', cogs: '12000', profit: '12000' }];
    expect(tanNarxTableTotals(rows, '62000')).toEqual({ revenue: '114000', cogs: '62000', profit: '52000', rounding: null });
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
