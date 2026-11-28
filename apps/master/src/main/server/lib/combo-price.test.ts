import { describe, expect, it } from 'vitest';
import { comboPrice } from './combo-price';

describe('comboPrice', () => {
  it('is each dish at its price, times its quantity', () => {
    expect(comboPrice([
      { quantity: 1, menuItem: { price: '45000' } },
      { quantity: 2, menuItem: { price: 5000 } },
    ])).toBe(55000);
  });
  it('is 0 for a set with no dishes', () => {
    expect(comboPrice([])).toBe(0);
  });
});
