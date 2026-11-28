import { describe, expect, it } from 'vitest';

import { cashChange } from './cash-change';

describe('cashChange (money rules D20)', () => {
  it('100 000 handed over for 95 000 in cash: Qaytim 5 000', () => {
    expect(cashChange(100_000, 95_000)).toEqual({ kind: 'change', amount: 5_000 });
  });

  it('the exact amount: Qaytim 0', () => {
    expect(cashChange(95_000, 95_000)).toEqual({ kind: 'change', amount: 0 });
  });

  it('90 000 for 95 000: 5 000 short', () => {
    expect(cashChange(90_000, 95_000)).toEqual({ kind: 'short', amount: 5_000 });
  });

  it('nothing typed: nothing to show', () => {
    expect(cashChange(0, 95_000)).toEqual({ kind: 'none' });
  });

  it('counts against the Naqd leg only: 50 000 for a 30 000 Naqd leg of a mixed bill', () => {
    expect(cashChange(50_000, 30_000)).toEqual({ kind: 'change', amount: 20_000 });
  });

  it('a Naqd leg of 0 has no Qaytim, whatever was typed as Olindi', () => {
    expect(cashChange(50_000, 0)).toEqual({ kind: 'none' });
  });

  it('a negative Olindi counts as 0', () => {
    expect([cashChange(-10_000, 95_000), cashChange(-10_000, 0)]).toEqual([{ kind: 'none' }, { kind: 'none' }]);
  });
});
