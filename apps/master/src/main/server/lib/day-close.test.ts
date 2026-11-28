import { describe, expect, it } from 'vitest';
import { closeDayFor, closeFigures, closeInputError, reportDaysDue, stampWithin } from './day-close';

describe('closeFigures (money rules §3.3)', () => {
  it('a shortage: 200 000 in the morning, 110 000 in, 40 000 out, 250 000 counted', () => {
    expect(closeFigures({ opening: 200000, cashIn: 110000, cashOut: 40000, counted: 250000, carryOver: 100000 }))
      .toEqual({ expected: 270000, diff: -20000, handedOver: 150000 });
  });
  it('a count that matches has Farq 0', () => {
    expect(closeFigures({ opening: 100000, cashIn: 76000, cashOut: 25000, counted: 151000, carryOver: 51000 }))
      .toEqual({ expected: 151000, diff: 0, handedOver: 100000 });
  });
  it('a surplus is a positive Farq', () => {
    expect(closeFigures({ opening: 0, cashIn: 45000, cashOut: 0, counted: 50000, carryOver: 0 }).diff).toBe(5000);
  });
  it('Kutilgan can go below zero when more left the till than was in it', () => {
    expect(closeFigures({ opening: 0, cashIn: 0, cashOut: 30000, counted: 0, carryOver: 0 }))
      .toEqual({ expected: -30000, diff: 30000, handedOver: 0 });
  });
  it('leaving everything in the drawer hands the owner 0', () => {
    expect(closeFigures({ opening: 40000, cashIn: 8000, cashOut: 0, counted: 48000, carryOver: 48000 }).handedOver).toBe(0);
  });
});

describe('closeInputError', () => {
  it('refuses leaving more than was counted', () => {
    expect(closeInputError({ counted: 250000, carryOver: 260000, firstClose: false }))
      .toBe("Ertaga qoladigan pul sanalgan puldan ko'p bo'lishi mumkin emas");
  });
  it('a first close needs Ertalab kassada', () => {
    expect(closeInputError({ counted: 250000, carryOver: 100000, firstClose: true }))
      .toBe("Birinchi yopish: ertalab kassada bo'lgan pulni kiriting");
  });
  it('a later close takes Ertalab kassada from the previous one', () => {
    expect(closeInputError({ counted: 1, carryOver: 0, opening: 5, firstClose: false }))
      .toBe('Ertalab kassada oldingi yopishdan olinadi');
  });
  it('accepts a valid close, including Ertaga qoladi equal to Sanaldi', () => {
    expect(closeInputError({ counted: 48000, carryOver: 48000, firstClose: false })).toBeNull();
    expect(closeInputError({ counted: 0, carryOver: 0, opening: 0, firstClose: true })).toBeNull();
  });
});

describe('reportDaysDue (D21 catch-up)', () => {
  it('every ended trading day after the last one done', () => {
    expect(reportDaysDue('2026-09-27', '2026-09-30')).toEqual(['2026-09-28', '2026-09-29']);
  });
  it('nothing when yesterday is done', () => {
    expect(reportDaysDue('2026-09-29', '2026-09-30')).toEqual([]);
  });
  it('a fresh install starts with yesterday only', () => {
    expect(reportDaysDue(null, '2026-09-30')).toEqual(['2026-09-29']);
  });
  it('at most the 7 latest days, oldest first', () => {
    expect(reportDaysDue('2026-09-01', '2026-09-30')).toEqual([
      '2026-09-23', '2026-09-24', '2026-09-25', '2026-09-26', '2026-09-27', '2026-09-28', '2026-09-29',
    ]);
  });
  it('crosses a month and a year', () => {
    expect(reportDaysDue('2026-09-30', '2026-10-02')).toEqual(['2026-10-01']);
    expect(reportDaysDue('2026-12-30', '2027-01-01')).toEqual(['2026-12-31']);
  });
  it('lastDone = yesterday owes nothing', () => {
    expect(reportDaysDue('2026-09-29', '2026-09-30')).toEqual([]);
  });
  it('a lastDone in the future owes nothing', () => {
    expect(reportDaysDue('2026-10-05', '2026-09-30')).toEqual([]);
    expect(reportDaysDue('2026-09-30', '2026-09-30')).toEqual([]);
  });
  it('exactly 7 days back owes 6 days, and 8 days back owes 7', () => {
    // currentDay 09-30, yesterday 09-29. lastDone 09-22: 23..29 is 7 days; 09-23 leaves 24..29 (6).
    expect(reportDaysDue('2026-09-23', '2026-09-30')).toEqual(['2026-09-24', '2026-09-25', '2026-09-26', '2026-09-27', '2026-09-28', '2026-09-29']);
    expect(reportDaysDue('2026-09-22', '2026-09-30')).toEqual(['2026-09-23', '2026-09-24', '2026-09-25', '2026-09-26', '2026-09-27', '2026-09-28', '2026-09-29']);
    expect(reportDaysDue('2026-09-21', '2026-09-30')).toHaveLength(7);
    expect(reportDaysDue('2026-09-21', '2026-09-30')[0]).toBe('2026-09-23');
  });
  it('a cap of 0 or less owes nothing, and a custom cap is honoured', () => {
    expect(reportDaysDue('2026-09-01', '2026-09-30', 0)).toEqual([]);
    expect(reportDaysDue(null, '2026-09-30', -1)).toEqual([]);
    expect(reportDaysDue('2026-09-01', '2026-09-30', 2)).toEqual(['2026-09-28', '2026-09-29']);
  });
  it('a very old lastDone is still cheap and still gives the 7 latest', () => {
    expect(reportDaysDue('2000-01-01', '2026-09-30')).toHaveLength(7);
  });
});

describe('stampWithin (a correction is booked inside its count and its day)', () => {
  const closedAt = new Date('2026-09-28T23:10:00+05:00');
  const windowStart = new Date('2026-09-28T05:00:00+05:00');
  const dayStart = new Date('2026-09-28T05:00:00+05:00');
  it('a moment before the count stays as it is', () => {
    const at = new Date('2026-09-28T12:00:00+05:00');
    expect(stampWithin({ at, closedAt, windowStart, dayStart })).toBe(at);
  });
  it('at or after the count it moves to one millisecond before it', () => {
    expect(stampWithin({ at: closedAt, closedAt, windowStart, dayStart }).getTime()).toBe(closedAt.getTime() - 1);
    expect(stampWithin({ at: new Date('2026-09-28T23:50:00+05:00'), closedAt, windowStart, dayStart }).getTime()).toBe(closedAt.getTime() - 1);
  });
  it('a count in the first second of the day cannot push the stamp before the window start', () => {
    const early = new Date(dayStart.getTime() + 500);
    expect(stampWithin({ at: new Date('2026-09-28T12:00:00+05:00'), closedAt: early, windowStart, dayStart }).getTime()).toBe(early.getTime() - 1);
    const tiny = new Date(dayStart.getTime() + 1);
    expect(stampWithin({ at: new Date('2026-09-28T12:00:00+05:00'), closedAt: tiny, windowStart, dayStart }).getTime()).toBe(dayStart.getTime());
  });
  it('a window that began before the day never lets the stamp leave the day', () => {
    const wide = new Date('2026-09-27T23:00:00+05:00');
    const first = new Date(dayStart.getTime());
    expect(stampWithin({ at: new Date('2026-09-28T12:00:00+05:00'), closedAt: first, windowStart: wide, dayStart }).getTime()).toBe(dayStart.getTime());
  });
});

describe('closeDayFor (a morning count closes the day it belongs to)', () => {
  const t = (hhmm: string) => new Date(`2026-11-29T${hhmm}:00+05:00`);
  it('04:59 is still the night of the previous trading day: that day, whatever its close', () => {
    expect(closeDayFor(t('04:59'), false)).toBe('2026-11-28');
    expect(closeDayFor(t('04:59'), true)).toBe('2026-11-28');
  });
  it('05:00 and 11:59 with no close of the previous day: the count is that day\'s close', () => {
    expect(closeDayFor(t('05:00'), false)).toBe('2026-11-28');
    expect(closeDayFor(t('11:59'), false)).toBe('2026-11-28');
  });
  it('05:00 and 11:59 when the previous day is closed: today, as before', () => {
    expect(closeDayFor(t('05:00'), true)).toBe('2026-11-29');
    expect(closeDayFor(t('11:59'), true)).toBe('2026-11-29');
  });
  it('from 12:00 on it is always today', () => {
    expect(closeDayFor(t('12:00'), false)).toBe('2026-11-29');
    expect(closeDayFor(t('23:59'), false)).toBe('2026-11-29');
  });
});
