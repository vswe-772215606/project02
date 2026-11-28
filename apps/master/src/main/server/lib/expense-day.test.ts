import { describe, expect, it } from 'vitest';
import { expenseDayRule } from './expense-day';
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
