import { describe, expect, it } from 'vitest';

import { formatMoney } from './format';
import { tradingDayKey } from './trading-day';
import { chiqimTile, dayTileValue, expenseEmptyText, payoutBlock, payoutRowLabel } from './chiqim-tile';

describe('chiqimTile (money rules D17)', () => {
  it("is the ledger's Chiqim with its Naqd/Karta split", () => {
    expect(chiqimTile({ chiqim: { naqd: '17000', karta: '0', jami: '17000' } })).toEqual({
      value: 17000,
      note: `Naqd ${formatMoney(17000)} · Karta ${formatMoney(0)}`,
    });
  });

  it('a day whose only movement is cash taken back is negative', () => {
    expect(chiqimTile({ chiqim: { naqd: '-5000', karta: '0', jami: '-5000' } }).value).toBe(-5000);
  });

  // Hand computed: a 12 000 naqd expense + a 5 000 payout = 17 000 naqd Chiqim; a 3 000 card expense makes jami 20 000.
  it('reads jami as given, never adds the split up', () => {
    expect(chiqimTile({ chiqim: { naqd: '17000', karta: '3000', jami: '20000' } }).value).toBe(20000);
  });
});

describe('payoutRowLabel', () => {
  it('names the waiter', () => {
    expect(payoutRowLabel('Aziz')).toBe('Ofitsiantga berildi: Aziz');
  });
});

// C3: a payout-only day (no expense rows, 45 000 paid to waiters, Chiqim 45 000).
const payoutDay = {
  money: { chiqim: { naqd: '45000', karta: '0', jami: '45000' } },
  outflow: { waiterPayouts: '45000' },
  lines: {
    waiterPayouts: [
      { id: 'p1', waiterId: 'w1', waiterName: 'Aziz', amount: '50000', note: null, paidAt: '2026-11-03T10:00:00.000Z' },
      { id: 'p2', waiterId: 'w1', waiterName: 'Aziz', amount: '-5000', note: 'Qaytardi', paidAt: '2026-11-03T11:00:00.000Z' },
    ],
  },
};

describe('dayTileValue (C3)', () => {
  it('reads the ledger figure once loaded', () => {
    expect(dayTileValue({ ledger: payoutDay, isError: false })).toEqual({ value: formatMoney(45000), note: `Naqd ${formatMoney(45000)} · Karta ${formatMoney(0)}` });
  });
  it('is Yuklanmoqda… only while the request is in flight', () => {
    expect(dayTileValue({ ledger: undefined, isError: false }).value).toBe('Yuklanmoqda…');
  });
  it('shows the error state when /api/finance/daily failed, never Yuklanmoqda… forever', () => {
    const v = dayTileValue({ ledger: undefined, isError: true });
    expect(v.value).toBe("Yuklab bo'lmadi");
    expect(v.value).not.toBe('Yuklanmoqda…');
  });
});

describe('payoutBlock (C3)', () => {
  it('heads the payout rows Ofitsiantlarga berildi and ends with their subtotal, read from the ledger', () => {
    const b = payoutBlock(payoutDay)!;
    expect(b.title).toBe('Ofitsiantlarga berildi');
    expect(b.rows).toHaveLength(2);
    expect(b.subtotal).toBe('45000');
    expect(b.rows.reduce((s, r) => s + Number(r.amount), 0)).toBe(Number(b.subtotal));
    expect(Number(b.subtotal)).toBe(Number(payoutDay.money.chiqim.jami));
  });
  it('is absent on a day without payouts', () => {
    expect(payoutBlock({ ...payoutDay, outflow: { waiterPayouts: '0' }, lines: { waiterPayouts: [] } })).toBeNull();
  });
});

describe('expenseEmptyText (C3)', () => {
  it("says Bugungi chiqimlar yo'q only when there are neither expenses nor payouts", () => {
    expect(expenseEmptyText({ isLoading: false, searching: false, payoutCount: 0 })).toBe("Bugungi chiqimlar yo'q");
    expect(expenseEmptyText({ isLoading: false, searching: false, payoutCount: 0, day: tradingDayKey() })).toBe("Bugungi chiqimlar yo'q");
    expect(expenseEmptyText({ isLoading: false, searching: false, payoutCount: 0, day: '2020-01-01' })).toBe("Shu kungi chiqimlar yo'q");
    expect(expenseEmptyText({ isLoading: false, searching: false, payoutCount: 2 })).toBeNull();
  });
  it('keeps the loading and search texts', () => {
    expect(expenseEmptyText({ isLoading: true, searching: false, payoutCount: 0 })).toBe('Yuklanmoqda…');
    expect(expenseEmptyText({ isLoading: false, searching: true, payoutCount: 2 })).toBe('Hech narsa topilmadi');
  });
});
