import { describe, expect, it } from 'vitest';
import { DEFAULT_ORDER_RULES, mayTakeOff, rulesFromResponse } from './sent-order-rules';

describe('what a waiter may take off an order', () => {
  it('is everything while the order is a draft, whatever the till rules', () => {
    expect(mayTakeOff('DRAFT', { canChangeSentOrders: false })).toBe(true);
  });

  it("is nothing on a sent order when the till keeps that for the admin", () => {
    expect(mayTakeOff('SENT', { canChangeSentOrders: false })).toBe(false);
  });

  it('is offered on a sent order when the owner has switched it on', () => {
    expect(mayTakeOff('SENT', { canChangeSentOrders: true })).toBe(true);
  });

  it('is never offered on a finished order', () => {
    expect(['CLOSED', 'CANCELED'].map((s) => mayTakeOff(s, { canChangeSentOrders: true }))).toEqual([false, false]);
  });
});

describe("reading the till's answer", () => {
  it('takes the flag as sent', () => {
    expect(rulesFromResponse({ canChangeSentOrders: false })).toEqual({ canChangeSentOrders: false });
    expect(rulesFromResponse({ canChangeSentOrders: true })).toEqual({ canChangeSentOrders: true });
  });

  it('treats an older till, or any odd answer, as allowing it: the till itself decides', () => {
    for (const body of [undefined, null, 'Not found', {}, { canChangeSentOrders: 'no' }]) {
      expect(rulesFromResponse(body)).toEqual(DEFAULT_ORDER_RULES);
    }
    expect(DEFAULT_ORDER_RULES.canChangeSentOrders).toBe(true);
  });
});
