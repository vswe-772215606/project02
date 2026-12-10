import { describe, expect, it } from 'vitest';

import { applyPayoutKey, dueView, editRange, monthLabel, owedView, payoutToast, periodLabel, rangeLabel, signedMoney, signedPayout, sinceNote } from './waiter-pay-view';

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

describe('rangeLabel', () => {
  it('writes both ends, the year once when it is the same', () => {
    expect(rangeLabel('2026-11-30', '2026-12-06')).toBe('30.11 – 06.12.2026');
  });
  it('writes both years across a new year', () => {
    expect(rangeLabel('2025-12-29', '2026-01-04')).toBe('29.12.2025 – 04.01.2026');
  });
  it('writes one day alone', () => {
    expect(rangeLabel('2026-12-06', '2026-12-06')).toBe('06.12.2026');
  });
});

describe('periodLabel', () => {
  it('names the days a payout pays for', () => {
    expect(periodLabel({ periodFrom: '2026-11-30', periodTo: '2026-12-06' })).toBe('30.11 – 06.12.2026 uchun');
  });
  it('is null for a payout that names no days', () => {
    expect(periodLabel({ periodFrom: null, periodTo: null })).toBeNull();
  });
});

describe('editRange', () => {
  const range = { from: '2026-11-30', to: '2026-12-06' };
  const today = '2026-12-10';
  it('takes a new start or a new end', () => {
    expect(editRange(range, { from: '2026-12-01' }, today)).toEqual({ from: '2026-12-01', to: '2026-12-06' });
    expect(editRange(range, { to: '2026-12-08' }, today)).toEqual({ from: '2026-11-30', to: '2026-12-08' });
  });
  it('never ends after today', () => {
    expect(editRange(range, { to: '2026-12-31' }, today)).toEqual({ from: '2026-11-30', to: '2026-12-10' });
    expect(editRange(range, { from: '2026-12-20' }, today)).toEqual({ from: '2026-12-10', to: '2026-12-10' });
  });
  it('lets the edited end win when the two cross', () => {
    expect(editRange(range, { from: '2026-12-08' }, today)).toEqual({ from: '2026-12-08', to: '2026-12-08' });
    expect(editRange(range, { to: '2026-11-20' }, today)).toEqual({ from: '2026-11-20', to: '2026-11-20' });
  });
  it('keeps the range when a date field is emptied', () => {
    expect(editRange(range, { from: '' }, today)).toEqual(range);
    expect(editRange(range, { to: '' }, today)).toEqual(range);
  });
});

describe('dueView', () => {
  it("what is left of the range is Davr qoldig'i", () => {
    expect(dueView('25000')).toEqual({ label: "Davr qoldig'i", amount: 25000, over: false });
    expect(dueView('0')).toEqual({ label: "Davr qoldig'i", amount: 0, over: false });
  });
  it('more given than the range earned is Ortiqcha berilgan, without the minus', () => {
    expect(dueView('-10000')).toEqual({ label: 'Ortiqcha berilgan', amount: 10000, over: true });
  });
});
