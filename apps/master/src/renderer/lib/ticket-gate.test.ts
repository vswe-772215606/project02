import { describe, expect, it } from 'vitest';

import { balanceLine, confirmBlocker, nextAmountSlot } from './ticket-gate';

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

describe('nextAmountSlot (Enter moves on)', () => {
  const cashCard = [{ method: 'CASH', amount: 60000 }, { method: 'CARD', amount: 40000 }];
  it('goes Chegirma, Naqd, Olindi, Karta, then nowhere (TASDIQLASH)', () => {
    expect(nextAmountSlot({ kind: 'discount' }, cashCard)).toEqual({ kind: 'payment', index: 0 });
    expect(nextAmountSlot({ kind: 'payment', index: 0 }, cashCard)).toEqual({ kind: 'received' });
    expect(nextAmountSlot({ kind: 'received' }, cashCard)).toEqual({ kind: 'payment', index: 1 });
    expect(nextAmountSlot({ kind: 'payment', index: 1 }, cashCard)).toBeNull();
  });
  it('has no Olindi row for a Naqd leg of 0, nor for a card leg', () => {
    const noCash = [{ method: 'CASH', amount: 0 }, { method: 'CARD', amount: 100000 }];
    expect(nextAmountSlot({ kind: 'payment', index: 0 }, noCash)).toEqual({ kind: 'payment', index: 1 });
  });
  it('a single Naqd leg ends at Olindi', () => {
    const one = [{ method: 'CASH', amount: 100000 }];
    expect(nextAmountSlot({ kind: 'payment', index: 0 }, one)).toEqual({ kind: 'received' });
    expect(nextAmountSlot({ kind: 'received' }, one)).toBeNull();
  });
  it('a slot that left the ticket has no next', () => {
    expect(nextAmountSlot({ kind: 'payment', index: 3 }, cashCard)).toBeNull();
    expect(nextAmountSlot({ kind: 'received' }, [{ method: 'CARD', amount: 5 }])).toBeNull();
  });
});
