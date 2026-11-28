import { describe, expect, it } from 'vitest';

import { tradingDaySchema } from './trading-day-schema';
import { isTradingDayKey } from './time';

describe('isTradingDayKey', () => {
  it.each(['2026-10-20', '2026-01-01', '2026-12-31', '2026-02-28', '2024-02-29'])('accepts %s', (value) => {
    expect(isTradingDayKey(value)).toBe(true);
  });

  it.each([
    // the shape is right, the day does not exist
    '2026-13-45', '2026-00-10', '2026-10-00', '2026-10-32', '2026-02-29', '2026-02-30', '2026-04-31', '2026-06-31',
    // the shape is wrong
    '20-10-2026', '2026-10-20T00:00', '2026-10-20 ', ' 2026-10-20', '2026-1-5', '2026-10', '', 'bugun',
  ])('refuses %j', (value) => {
    expect(isTradingDayKey(value)).toBe(false);
  });
});

describe('tradingDaySchema', () => {
  it('gives the day back unchanged', () => {
    expect(tradingDaySchema.parse('2026-10-20')).toBe('2026-10-20');
  });

  it("refuses a day that does not exist, saying Sana noto'g'ri", () => {
    const result = tradingDaySchema.safeParse('2026-13-45');
    expect(result.success).toBe(false);
    expect(result.success ? [] : result.error.issues.map((issue) => issue.message)).toEqual(["Sana noto'g'ri"]);
  });

  it('refuses anything that is not a string', () => {
    expect(tradingDaySchema.safeParse(20261020).success).toBe(false);
    expect(tradingDaySchema.safeParse(null).success).toBe(false);
    expect(tradingDaySchema.safeParse(undefined).success).toBe(false);
  });

  it('can be optional where a query may leave the day out', () => {
    expect(tradingDaySchema.optional().parse(undefined)).toBeUndefined();
    expect(tradingDaySchema.optional().safeParse('2026-02-30').success).toBe(false);
  });
});
