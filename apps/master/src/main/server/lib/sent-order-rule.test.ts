import { describe, expect, it } from 'vitest';
import { sentChangeNeedsAdmin } from './sent-order-rule';

describe('taking something off a sent bill', () => {
  it("is the admin's once the order is SENT", () => {
    expect(sentChangeNeedsAdmin({ role: 'WAITER', status: 'SENT', waiterSentEdits: false })).toBe(true);
  });

  it("is still the waiter's own business while the order is a DRAFT", () => {
    expect(sentChangeNeedsAdmin({ role: 'WAITER', status: 'DRAFT', waiterSentEdits: false })).toBe(false);
  });

  it('never stops an admin or the owner', () => {
    expect(['ADMIN', 'OWNER'].map((role) => sentChangeNeedsAdmin({ role, status: 'SENT', waiterSentEdits: false })))
      .toEqual([false, false]);
  });

  it('is lifted for waiters when the owner turns the switch on', () => {
    expect(sentChangeNeedsAdmin({ role: 'WAITER', status: 'SENT', waiterSentEdits: true })).toBe(false);
  });
});
