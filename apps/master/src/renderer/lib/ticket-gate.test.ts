import { describe, expect, it } from 'vitest';

import { balanceLine, confirmBlocker } from './ticket-gate';

describe('confirmBlocker', () => {
  it('lets a plain bill through', () => {
    expect(confirmBlocker({ discount: 0, discountReason: '', needsDebtor: false })).toBeNull();
  });

  it('holds a 5 000 discount until it has a reason', () => {
    expect(confirmBlocker({ discount: 5000, discountReason: '   ', needsDebtor: false })).toBe('Chegirma sababini yozing');
    expect(confirmBlocker({ discount: 5000, discountReason: 'Doimiy mijoz', needsDebtor: false })).toBeNull();
  });

  it('holds a nasiya until it has a debtor', () => {
    expect(confirmBlocker({ discount: 5000, discountReason: 'Doimiy mijoz', needsDebtor: true })).toBe('Qarzdorni tanlang');
  });

  it('asks for the reason first: it is the field the operator just left', () => {
    expect(confirmBlocker({ discount: 5000, discountReason: '', needsDebtor: true })).toBe('Chegirma sababini yozing');
  });
});

describe('balanceLine', () => {
  it('names a shortfall Yetmayapti, with the figure the ticket always showed (due - paid)', () => {
    expect(balanceLine(100000, 90000)).toEqual({ label: 'Yetmayapti', amount: 10000 });
  });
  it('names an excess Ortiqcha', () => {
    expect(balanceLine(100000, 105000)).toEqual({ label: 'Ortiqcha', amount: 5000 });
  });
  it('is null when the legs balance', () => {
    expect(balanceLine(100000, 100000)).toBeNull();
  });
});
