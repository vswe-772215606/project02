import { describe, expect, it } from 'vitest';
import { expenseDayRule, isCorrectionRow, isCountedMoment, isLaterThanNow } from './expense-day';
import { tradingDayOf } from './time';

const today = '2026-10-01';

describe('expenseDayRule', () => {
  it('today is an ordinary entry', () => {
    expect(expenseDayRule({ day: today, today, closed: false, correction: false })).toEqual({ ok: true, isCorrection: false });
  });
  it('today stays ordinary even when the client says correction', () => {
    expect(expenseDayRule({ day: today, today, closed: false, correction: true })).toEqual({ ok: true, isCorrection: false });
  });
  it('a closed day without the correction flag is refused', () => {
    expect(expenseDayRule({ day: '2026-09-30', today, closed: true, correction: false })).toEqual({ ok: false, error: 'PAST_DAY_NEEDS_CORRECTION' });
  });
  it('a closed day with the flag is a correction, however far back (D23)', () => {
    expect(expenseDayRule({ day: '2025-01-15', today, closed: true, correction: true })).toEqual({ ok: true, isCorrection: true });
  });
  it('a past day the caller reports not closed is ordinary (the pure rule; isClosedDay never says so today)', () => {
    expect(expenseDayRule({ day: '2026-09-30', today, closed: false, correction: false })).toEqual({ ok: true, isCorrection: false });
  });
  it('a later day is refused, flag or not', () => {
    expect(expenseDayRule({ day: '2026-10-02', today, closed: false, correction: true })).toEqual({ ok: false, error: 'FUTURE_DAY' });
  });
  it('04:30 belongs to the evening before (D11), so it is not a past day', () => {
    expect(tradingDayOf(new Date('2026-10-01T04:30:00+05:00'))).toBe('2026-09-30');
    expect(tradingDayOf(new Date('2026-10-01T05:00:00+05:00'))).toBe('2026-10-01');
  });
});

describe('isCountedMoment', () => {
  const count = new Date('2026-10-01T23:10:00+05:00');
  const base = { day: today, today, pastDayClosed: false, latestCloseAt: count };
  it('a past day the correction rule calls closed is counted, with or without a close', () => {
    expect(isCountedMoment({ ...base, day: '2026-09-30', pastDayClosed: true, at: new Date('2026-09-30T12:00:00+05:00'), latestCloseAt: null })).toBe(true);
  });
  it('today, before today\'s count, is counted; at or after it, it is the next window\'s', () => {
    expect(isCountedMoment({ ...base, at: new Date('2026-10-01T14:00:00+05:00') })).toBe(true);
    expect(isCountedMoment({ ...base, at: new Date(count.getTime() - 1) })).toBe(true);
    expect(isCountedMoment({ ...base, at: count })).toBe(false);
    expect(isCountedMoment({ ...base, at: new Date('2026-10-01T23:30:00+05:00') })).toBe(false);
  });
  it('today with no close yet is never counted', () => {
    expect(isCountedMoment({ ...base, at: new Date('2026-10-01T14:00:00+05:00'), latestCloseAt: null })).toBe(false);
  });
  it('a counted moment today needs the flag, and with it is a correction', () => {
    expect(expenseDayRule({ day: today, today, closed: true, correction: false })).toEqual({ ok: false, error: 'PAST_DAY_NEEDS_CORRECTION' });
    expect(expenseDayRule({ day: today, today, closed: true, correction: true })).toEqual({ ok: true, isCorrection: true });
  });
});

describe('isCorrectionRow', () => {
  const count = new Date('2026-10-01T23:10:00+05:00');
  const before = new Date('2026-10-01T14:00:00+05:00');
  it('an entry of an earlier trading day than the day it was written is a correction', () => {
    expect(isCorrectionRow({ occurredAt: new Date('2026-09-30T12:00:00+05:00'), createdAt: before, closedAts: [] })).toBe(true);
  });
  it('an ordinary entry of today is not, and neither is one made before the count', () => {
    expect(isCorrectionRow({ occurredAt: before, createdAt: new Date('2026-10-01T14:05:00+05:00'), closedAts: [] })).toBe(false);
    expect(isCorrectionRow({ occurredAt: before, createdAt: new Date('2026-10-01T14:05:00+05:00'), closedAts: [count] })).toBe(false);
  });
  it("an entry of today's counted window, written after the count, is a correction", () => {
    expect(isCorrectionRow({ occurredAt: before, createdAt: new Date('2026-10-01T23:20:00+05:00'), closedAts: [count] })).toBe(true);
  });
  it('an entry after the count is the next window\'s, so it is not', () => {
    expect(isCorrectionRow({ occurredAt: new Date('2026-10-01T23:15:00+05:00'), createdAt: new Date('2026-10-01T23:20:00+05:00'), closedAts: [count] })).toBe(false);
  });
});

describe('isLaterThanNow: an expense is never dated after the moment it is written', () => {
  const now = new Date('2026-10-01T10:00:00+05:00');
  const plus = (ms: number) => new Date(now.getTime() + ms);
  it('now, or any earlier moment, is fine', () => {
    expect(isLaterThanNow(now, now)).toBe(false);
    expect(isLaterThanNow(plus(-3_600_000), now)).toBe(false);
  });
  it('up to 60 s ahead is a clock skew, accepted', () => {
    expect(isLaterThanNow(plus(60_000), now)).toBe(false);
  });
  it('one millisecond past the 60 s is the future, refused', () => {
    expect(isLaterThanNow(plus(60_001), now)).toBe(true);
  });
  it('later the same trading day (23:30 at 10:00) is refused', () => {
    expect(isLaterThanNow(new Date('2026-10-01T23:30:00+05:00'), now)).toBe(true);
  });
});
