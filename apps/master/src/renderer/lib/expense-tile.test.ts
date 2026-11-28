import { describe, expect, it } from 'vitest';

import { formatMoney } from './format';
import { chiqimTile, expenseSideTiles, paymentMethodLabel, searchNet } from './expense-tile';

const totals = { cashOut: '300000', cashOutNaqd: '240000', cashOutKarta: '60000' };

describe('chiqimTile (money rules D10, D17)', () => {
  it('not searching: the server figure with its Naqd/Karta split, not a sum of rows', () => {
    expect(chiqimTile({ searching: false, totals, rowsNet: 999 })).toEqual({
      label: 'Chiqim',
      amount: 300_000,
      note: `Naqd ${formatMoney(240_000)} · Karta ${formatMoney(60_000)}`,
    });
  });

  it('searching: the visible rows sum, labelled as the search result', () => {
    expect(chiqimTile({ searching: true, totals, rowsNet: 45_000 })).toEqual({
      label: 'Yozuvlar jami',
      amount: 45_000,
      note: 'Qidiruv natijasi',
    });
  });

  it('day not loaded yet: zero, no split note', () => {
    expect(chiqimTile({ searching: false, totals: undefined, rowsNet: 0 })).toEqual({
      label: 'Chiqim',
      amount: 0,
      note: '',
    });
  });

  it('a payload with the total but a missing split field shows no Naqd/Karta note', () => {
    expect(chiqimTile({ searching: false, totals: { cashOut: '300000', cashOutNaqd: '240000' }, rowsNet: 0 }))
      .toEqual({ label: 'Chiqim', amount: 300_000, note: '' });
    expect(chiqimTile({ searching: false, totals: { cashOut: '300000', cashOutKarta: '60000' }, rowsNet: 0 }))
      .toEqual({ label: 'Chiqim', amount: 300_000, note: '' });
    expect(chiqimTile({ searching: false, totals: { cashOut: '300000' }, rowsNet: 0 }))
      .toEqual({ label: 'Chiqim', amount: 300_000, note: '' });
  });

  it('a zero day shows a consistent note: total 0 = Naqd 0 + Karta 0', () => {
    expect(chiqimTile({ searching: false, totals: { cashOut: '0', cashOutNaqd: '0', cashOutKarta: '0' }, rowsNet: 0 }))
      .toEqual({ label: 'Chiqim', amount: 0, note: 'Naqd 0 · Karta 0' });
  });
});

describe('paymentMethodLabel', () => {
  it('names the two methods', () => {
    expect(paymentMethodLabel('CASH')).toBe('Naqd');
    expect(paymentMethodLabel('CARD')).toBe('Karta');
  });
});

describe('expenseSideTiles: the Qaytishi kutilayotgan avans and Bekor qilingan tiles read the payload', () => {
  // Rows on screen would add up to pending 999 and reversed 888; the server's totals say otherwise,
  // and the tiles show the server's figures, never a sum of rows.
  const day = { pendingAvans: '20000', reversedToday: '50000' };
  const search = { net: '30000', pendingAvans: '15000', reversed: '7000' };

  it('the day list: totals.pendingAvans and totals.reversedToday', () => {
    expect(expenseSideTiles({ searching: false, day, search: undefined })).toEqual({ pendingAvans: 20_000, reversed: 50_000 });
  });

  it('a search: the search response totals over the matching rows', () => {
    expect(expenseSideTiles({ searching: true, day, search })).toEqual({ pendingAvans: 15_000, reversed: 7_000 });
  });

  it('not loaded yet: zero', () => {
    expect(expenseSideTiles({ searching: true, day, search: undefined })).toEqual({ pendingAvans: 0, reversed: 0 });
    expect(expenseSideTiles({ searching: false, day: undefined, search })).toEqual({ pendingAvans: 0, reversed: 0 });
  });

  it('Yozuvlar jami reads the search payload net, not the rows', () => {
    expect(chiqimTile({ searching: true, totals: undefined, rowsNet: searchNet(search) }).amount).toBe(30_000);
    expect(searchNet(undefined)).toBe(0);
  });
});
