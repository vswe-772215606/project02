import { afterEach, describe, expect, it } from 'vitest';

import {
  clockToTradingMinutes,
  isSameTradingDay,
  isTradingDayKey,
  shiftTradingDay,
  tradingDayAnchor,
  tradingDayOf,
  tradingDayRange,
  tradingDayRangeAt,
  tradingDayStart,
  tradingMinutes,
  tradingMonthOf,
  tradingMonthRange,
} from './time';

/** Tashkent wall-clock time, e.g. at('2026-09-30T02:30'). */
const at = (local: string): Date => new Date(`${local}:00+05:00`);
const iso = (d: Date) => d.toISOString();

const ORIGINAL_TZ = process.env.TZ;
afterEach(() => {
  process.env.TZ = ORIGINAL_TZ;
});

describe('tradingDayOf', () => {
  it.each([
    ['2026-09-29T05:00', '2026-09-29'],
    ['2026-09-29T23:59', '2026-09-29'],
    ['2026-09-30T00:00', '2026-09-29'],
    ['2026-09-30T02:30', '2026-09-29'],
    ['2026-09-30T04:59', '2026-09-29'],
    ['2026-09-30T05:00', '2026-09-30'],
    ['2026-10-01T02:00', '2026-09-30'],
    ['2027-01-01T04:00', '2026-12-31'],
    ['2028-03-01T03:00', '2028-02-29'],
  ])('a moment at %s Tashkent belongs to the trading day %s', (local, key) => {
    expect(tradingDayOf(at(local))).toBe(key);
  });

  it('does not depend on the machine time zone', () => {
    for (const tz of ['UTC', 'Asia/Tashkent', 'America/New_York', 'Asia/Tokyo']) {
      process.env.TZ = tz;
      expect([
        tradingDayOf(at('2026-09-30T02:30')),
        tradingDayOf(at('2026-09-30T04:59')),
        tradingDayOf(at('2026-09-30T05:00')),
      ], tz).toEqual(['2026-09-29', '2026-09-29', '2026-09-30']);
    }
  });

  it('is the UTC date of the instant, which the waiter app relies on', () => {
    for (let t = Date.parse('2026-01-01T00:00:00Z'); t < Date.parse('2027-01-01T00:00:00Z'); t += 3_600_000) {
      const d = new Date(t);
      expect(tradingDayOf(d)).toBe(d.toISOString().slice(0, 10));
    }
  });
});

describe('tradingDayStart and tradingDayRange', () => {
  it('starts the trading day at 05:00 Tashkent', () => {
    expect(iso(tradingDayStart('2026-09-29'))).toBe('2026-09-29T00:00:00.000Z');
  });

  it('is half-open: 04:59:59.999 the next morning is inside, 05:00 is not', () => {
    const { start, end } = tradingDayRange('2026-09-29');
    expect({ start: iso(start), end: iso(end) }).toEqual({
      start: '2026-09-29T00:00:00.000Z',
      end: '2026-09-30T00:00:00.000Z',
    });
    expect(new Date('2026-09-30T04:59:59.999+05:00') < end).toBe(true);
    expect(at('2026-09-30T05:00') < end).toBe(false);
  });

  it('round-trips every day of 2026 and of the leap year 2028', () => {
    for (const year of [2026, 2028]) {
      for (let t = Date.UTC(year, 0, 1); t < Date.UTC(year + 1, 0, 1); t += 86_400_000) {
        const key = new Date(t).toISOString().slice(0, 10);
        expect(tradingDayOf(tradingDayStart(key))).toBe(key);
      }
    }
  });

  it.each(['2026-9-29', '2026-02-30', '2026-13-01', '29.09.2026', ''])('refuses %j with a 400', (key) => {
    expect(isTradingDayKey(key)).toBe(false);
    expect(() => tradingDayStart(key)).toThrow(expect.objectContaining({ code: 'VALIDATION', httpStatus: 400 }));
  });
});

describe('tradingDayRangeAt', () => {
  it('gives the range of the trading day an instant falls in', () => {
    expect(tradingDayRangeAt(at('2026-09-30T02:30'))).toEqual(tradingDayRange('2026-09-29'));
  });
});

describe('shiftTradingDay', () => {
  it.each([
    ['2026-09-30', 1, '2026-10-01'],
    ['2026-03-01', -1, '2026-02-28'],
    ['2028-03-01', -1, '2028-02-29'],
    ['2026-12-31', 1, '2027-01-01'],
    ['2026-09-30', 0, '2026-09-30'],
  ])('%s shifted by %i is %s', (key, days, expected) => {
    expect(shiftTradingDay(key, days)).toBe(expected);
  });
});

describe('tradingDayAnchor', () => {
  it('counts back from the trading day in progress, not the calendar day', () => {
    const now = at('2026-10-01T02:00');
    expect([0, 1, -1].map((n) => iso(tradingDayAnchor(n, now)))).toEqual([
      '2026-09-30T00:00:00.000Z',
      '2026-09-29T00:00:00.000Z',
      '2026-10-01T00:00:00.000Z',
    ]);
  });
});

describe('isSameTradingDay', () => {
  it('joins 23:00 and the 04:00 after it, and splits 04:59 from 05:00', () => {
    expect(isSameTradingDay(at('2026-09-29T23:00'), at('2026-09-30T04:00'))).toBe(true);
    expect(isSameTradingDay(at('2026-09-30T04:59'), at('2026-09-30T05:00'))).toBe(false);
  });
});

describe('trading months', () => {
  it('puts 02:00 on the 1st in the month before', () => {
    expect(tradingMonthOf(at('2026-10-01T02:00'))).toBe('2026-09');
    expect(tradingMonthOf(at('2026-10-01T05:00'))).toBe('2026-10');
  });

  it('runs from 05:00 on the 1st to 05:00 on the next 1st', () => {
    const sep = tradingMonthRange('2026-09');
    const dec = tradingMonthRange('2026-12');
    expect([iso(sep.start), iso(sep.end), iso(dec.end)]).toEqual([
      '2026-09-01T00:00:00.000Z',
      '2026-10-01T00:00:00.000Z',
      '2027-01-01T00:00:00.000Z',
    ]);
  });

  it('refuses a month that does not exist with a 400', () => {
    expect(() => tradingMonthRange('2026-13')).toThrow(expect.objectContaining({ code: 'VALIDATION' }));
  });
});

describe('the trading clock', () => {
  it.each([
    ['2026-09-29T05:00', 0],
    ['2026-09-29T23:30', 1110],
    ['2026-09-30T00:30', 1170],
    ['2026-09-30T04:59', 1439],
  ])('%s is minute %i of its trading day', (local, minutes) => {
    expect(tradingMinutes(at(local))).toBe(minutes);
  });

  it('places a configured wall-clock time on the trading clock', () => {
    expect([
      clockToTradingMinutes(23, 30),
      clockToTradingMinutes(2, 0),
      clockToTradingMinutes(5, 0),
      clockToTradingMinutes(4, 59),
    ]).toEqual([1110, 1260, 0, 1439]);
  });
});
