import { describe, expect, it } from 'vitest';
import { restoreSplit } from './stock-restore';

describe('restoreSplit (D26)', () => {
  it('a line never counted returns everything', () => {
    expect(restoreSplit({ quantity: 5, countedQty: 0 }, 5)).toEqual({ toStock: 5, countedQtyAfter: 0 });
  });
  it('a line the Sanoq counted returns nothing', () => {
    expect(restoreSplit({ quantity: 5, countedQty: 5 }, 5)).toEqual({ toStock: 0, countedQtyAfter: 0 });
  });
  it('a decrease returns the portions added after the Sanoq first', () => {
    expect(restoreSplit({ quantity: 7, countedQty: 5 }, 3)).toEqual({ toStock: 2, countedQtyAfter: 4 });
  });
  it('a small decrease within the new portions keeps the counted ones', () => {
    expect(restoreSplit({ quantity: 7, countedQty: 5 }, 1)).toEqual({ toStock: 1, countedQtyAfter: 5 });
  });
  it('never returns more than the line holds', () => {
    expect(restoreSplit({ quantity: 2, countedQty: 0 }, 9)).toEqual({ toStock: 2, countedQtyAfter: 0 });
  });
});
