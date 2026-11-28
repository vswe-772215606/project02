import { describe, expect, it } from 'vitest';

import { canPayInView, applyPayoutKey, monthLabel, owedView, payoutToast, shiftMonth, signedMoney, signedPayout, sinceNote } from './waiter-pay-view';

describe('shiftMonth', () => {
  it('steps back and forward across a year', () => {
    expect(shiftMonth('2026-10', -1)).toBe('2026-09');
    expect(shiftMonth('2026-01', -1)).toBe('2025-12');
    expect(shiftMonth('2026-12', 1)).toBe('2027-01');
  });
});

describe('monthLabel', () => {
  it('names the month in Uzbek', () => {
    expect(monthLabel('2026-10')).toBe('Oktabr 2026');
    expect(monthLabel('2026-09')).toBe('Sentabr 2026');
    expect(monthLabel('2026-01')).toBe('Yanvar 2026');
  });
});

describe('owedView', () => {
  it('a positive balance is Qoldiq', () => {
    expect(owedView('25000')).toEqual({ label: 'Qoldiq', amount: 25000, over: false });
  });
  it('a negative balance is Ortiqcha berilgan, shown without the minus', () => {
    expect(owedView('-10000')).toEqual({ label: 'Ortiqcha berilgan', amount: 10000, over: true });
  });
  it('zero is Qoldiq 0', () => {
    expect(owedView('0')).toEqual({ label: 'Qoldiq', amount: 0, over: false });
  });
});

describe('signedPayout', () => {
  it('giving is positive, taking cash back is negative', () => {
    expect(signedPayout(10000, 'give')).toBe(10000);
    expect(signedPayout(5000, 'take-back')).toBe(-5000);
  });
});

describe('payoutToast', () => {
  it('says what happened, with grouped so\'m', () => {
    expect(payoutToast('Aziz', 10000)).toBe("Aziz: 10 000 so'm berildi");
    expect(payoutToast('Aziz', -5000)).toBe("Aziz: 5 000 so'm qaytarib olindi");
  });
});

describe('sinceNote', () => {
  it('names the day Qoldiq starts from', () => {
    expect(sinceNote('2026-10-01')).toBe('Qoldiq 01.10.2026 dan beri hisoblanadi.');
  });
});

describe('applyPayoutKey', () => {
  it('builds an amount digit by digit and takes it back with backspace', () => {
    expect(applyPayoutKey(12, '3')).toBe(123);
    expect(applyPayoutKey(123, 'backspace')).toBe(12);
    expect(applyPayoutKey(12, '000')).toBe(12000);
  });
  it('ignores the decimal key: a payout is whole so\'m', () => {
    expect(applyPayoutKey(12, 'decimal')).toBe(12);
  });
  it('stops at 15 digits, the most the server takes', () => {
    expect(applyPayoutKey(999_999_999_999_999, '1')).toBe(999_999_999_999_999);
    expect(applyPayoutKey(9_999_999_999_999, '000')).toBe(9_999_999_999_999);
    expect(applyPayoutKey(99_999_999_999_999, '9')).toBe(999_999_999_999_999);
  });
});

describe('signedMoney', () => {
  const plain = (text: string) => text.replace(/\u00a0/g, ' ');
  it('writes a negative with the real minus sign U+2212, a positive and zero without a sign', () => {
    expect([signedMoney(-25000), signedMoney(25000), signedMoney(0)].map(plain)).toEqual(['\u221225 000', '25 000', '0']);
    expect(signedMoney(-25000).startsWith('\u2212')).toBe(true);
    expect(signedMoney(-25000)).not.toContain('-');
  });
});

describe('canPayInView', () => {
  const now = new Date('2026-10-20T10:00:00Z'); // trading month 2026-10
  it('a month the page asked for is payable only when it is the current trading month', () => {
    expect(canPayInView('2026-10', '2026-10', now)).toBe(true);
    expect(canPayInView('2026-09', '2026-09', now)).toBe(false);
  });
  it('mounted without a month (the day-close form) it is payable, whatever month the server answers', () => {
    expect(canPayInView(undefined, '2026-10', now)).toBe(true);
    expect(canPayInView(undefined, '2026-11', now)).toBe(true); // the browser clock may disagree with the server's
    expect(canPayInView(undefined, undefined, now)).toBe(true);
  });
  it('with a month requested and no answer yet, the requested month decides', () => {
    expect(canPayInView('2026-09', undefined, now)).toBe(false);
  });
});
