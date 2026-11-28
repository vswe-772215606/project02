import { describe, expect, it } from 'vitest';

import { formatMoney } from './format';
import { chiqimTile, payoutRowLabel } from './chiqim-tile';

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
