import { describe, expect, it } from 'vitest';

import { billTotals, discountReasonFor } from './bill-math';

describe('discountReasonFor (money rules D3)', () => {
  it('needs no reason when nothing is taken off', () => {
    expect(discountReasonFor(0, undefined)).toBeNull();
    expect(discountReasonFor(0, 'Doimiy mijoz')).toBeNull();
  });

  it('keeps the reason, trimmed, when a discount is given', () => {
    expect(discountReasonFor(10000, '  Doimiy mijoz ')).toBe('Doimiy mijoz');
  });

  it.each([undefined, null, '', '   '])('refuses a 5 000 discount with reason %j', (reason) => {
    expect(() => discountReasonFor(5000, reason)).toThrowError(
      expect.objectContaining({ code: 'VALIDATION', message: 'Chegirma sababini yozing' }),
    );
  });
});

describe('billTotals (money-model §3)', () => {
  const osh = (quantity: number, isCanceled = false) => ({ kind: 'FOOD' as const, unitPrice: 45000, quantity, isCanceled });
  const xizmat = (quantity: number) => ({ kind: 'SERVICE' as const, unitPrice: 5000, quantity, isCanceled: false });

  it('food 90 000 + Xizmat haqi 15 000 − Chegirma 10 000 = 95 000', () => {
    expect(billTotals([osh(2), xizmat(3)], 10000)).toEqual({ subtotal: 90000, discountAmount: 10000, serviceCharge: 15000, total: 95000 });
  });

  it('has no cap: 150 000 off 200 000 of food leaves 50 000 (D3)', () => {
    const food = [{ kind: 'FOOD' as const, unitPrice: 200000, quantity: 1, isCanceled: false }];
    expect(billTotals(food, 150000).total).toBe(50000);
  });

  it('stops at the food: Xizmat haqi is still owed on a comped meal', () => {
    const food = [{ kind: 'FOOD' as const, unitPrice: 100000, quantity: 1, isCanceled: false }];
    expect(billTotals([...food, { kind: 'SERVICE' as const, unitPrice: 6000, quantity: 1, isCanceled: false }], 150000))
      .toEqual({ subtotal: 100000, discountAmount: 100000, serviceCharge: 6000, total: 6000 });
  });

  it('does not bill a cancelled line', () => {
    expect(billTotals([osh(1), osh(3, true)], null).total).toBe(45000);
  });

  it('refuses a negative discount', () => {
    expect(() => billTotals([osh(1)], -5000)).toThrowError(expect.objectContaining({ code: 'VALIDATION' }));
  });
});
