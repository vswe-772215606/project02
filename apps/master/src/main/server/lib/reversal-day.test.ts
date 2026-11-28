import { describe, expect, it } from 'vitest';
import { reversalOffsetsCashOut } from './reversal-day';

describe('reversalOffsetsCashOut (the same-trading-day rule, money rules D17)', () => {
  it('a reversal on the day of its original gives the money back that day', () => {
    expect(reversalOffsetsCashOut('2026-11-05', '2026-11-05')).toBe(true);
  });
  it('a reversal on a later day does not: the cash left on the earlier day', () => {
    expect(reversalOffsetsCashOut('2026-11-05', '2026-11-06')).toBe(false);
  });
  it('a reversal whose original is not among the rows read does not', () => {
    expect(reversalOffsetsCashOut(undefined, '2026-11-06')).toBe(false);
  });
});
