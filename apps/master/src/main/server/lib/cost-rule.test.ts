import { describe, expect, it } from 'vitest';
import { missingRequiredCost } from './cost-rule';

describe('missingRequiredCost (D4)', () => {
  it('a food dish saved without a tan narx is refused', () => {
    expect(missingRequiredCost({ kind: 'FOOD', costPrice: null, changed: ['name', 'price', 'costPrice'] })).toBe(true);
  });
  it('an old dish with no tan narx cannot be renamed without one', () => {
    expect(missingRequiredCost({ kind: 'FOOD', costPrice: null, changed: ['name'] })).toBe(true);
  });
  it('an old dish with no tan narx can still be switched off and on', () => {
    expect(missingRequiredCost({ kind: 'FOOD', costPrice: null, changed: ['isActive'] })).toBe(false);
  });
  it('an empty patch changes nothing and is not refused', () => {
    expect(missingRequiredCost({ kind: 'FOOD', costPrice: null, changed: [] })).toBe(false);
  });
  it('a dish with a tan narx is fine', () => {
    expect(missingRequiredCost({ kind: 'FOOD', costPrice: '1000', changed: ['name'] })).toBe(false);
  });
  it('Xizmat haqi never has one', () => {
    expect(missingRequiredCost({ kind: 'SERVICE', costPrice: null, changed: ['name'] })).toBe(false);
  });
});
