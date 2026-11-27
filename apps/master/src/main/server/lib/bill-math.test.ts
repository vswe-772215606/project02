import { describe, expect, it } from 'vitest';

import { discountReasonFor } from './bill-math';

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
