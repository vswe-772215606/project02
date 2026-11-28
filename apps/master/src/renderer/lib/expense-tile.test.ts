import { describe, expect, it } from 'vitest';

import { formatMoney } from './format';
import { chiqimTile, paymentMethodLabel } from './expense-tile';

const totals = { cashOut: '300000', cashOutNaqd: '240000', cashOutKarta: '60000' };

describe('chiqimTile (money rules D10, D17)', () => {
  it('not searching: the server figure with its Naqd/Karta split, not a sum of rows', () => {
    expect(chiqimTile({ searching: false, totals, rowsNet: 999 })).toEqual({
      amount: 300_000,
      note: `Naqd ${formatMoney(240_000)} · Karta ${formatMoney(60_000)}`,
    });
  });

  it('searching: the visible rows sum, labelled as the search result', () => {
    expect(chiqimTile({ searching: true, totals, rowsNet: 45_000 })).toEqual({
      amount: 45_000,
      note: 'Qidiruv natijasi',
    });
  });

  it('day not loaded yet: zero, no split', () => {
    expect(chiqimTile({ searching: false, totals: undefined, rowsNet: 0 })).toEqual({
      amount: 0,
      note: 'Naqd 0 · Karta 0',
    });
  });
});

describe('paymentMethodLabel', () => {
  it('names the two methods', () => {
    expect(paymentMethodLabel('CASH')).toBe('Naqd');
    expect(paymentMethodLabel('CARD')).toBe('Karta');
  });
});
