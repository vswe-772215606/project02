import { afterEach, describe, expect, it } from 'vitest';

import { formatDateTimeUZ, formatDayKeyLongUZ, formatDayKeyUZ, formatDayMonthTimeUZ, formatUZS } from './format';

const ORIGINAL_TZ = process.env.TZ;
afterEach(() => {
  process.env.TZ = ORIGINAL_TZ;
});

describe('dates on paper', () => {
  it('a bill printed at 00:30 Tashkent shows 30.09.2026 00:30 whatever the machine zone', () => {
    for (const tz of ['Asia/Tashkent', 'UTC', 'America/New_York']) {
      process.env.TZ = tz;
      expect(formatDateTimeUZ(new Date('2026-09-30T00:30:00+05:00')), tz).toBe('30.09.2026 00:30');
    }
  });

  it('the PDF row time is day, month and Tashkent time', () => {
    process.env.TZ = 'UTC';
    expect(formatDayMonthTimeUZ(new Date('2026-09-30T02:30:00+05:00'))).toBe('30.09 02:30');
  });

  it('a day key prints as DD.MM.YYYY', () => {
    expect(formatDayKeyUZ('2026-09-29')).toBe('29.09.2026');
  });

  it('a day key prints long, with the Uzbek month', () => {
    expect([formatDayKeyLongUZ('2026-09-29'), formatDayKeyLongUZ('2026-01-05')]).toEqual(['29 Sentabr 2026', '5 Yanvar 2026']);
  });

  it("so'm on paper stay grouped with an ASCII space", () => {
    expect(formatUZS(1673000)).toBe('1 673 000');
  });
});
