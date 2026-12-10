import { describe, expect, it } from 'vitest';

import { dayWord, isCurrentTradingMonth, isSameTradingDay, nightNote, presetRange, shiftDayKey, tradingDayKey, tradingMonthKey } from './trading-day';

const at = (local: string): Date => new Date(`${local}:00+05:00`);

describe('tradingDayKey', () => {
  it.each([
    ['2026-09-30T04:59', '2026-09-29'],
    ['2026-09-30T05:00', '2026-09-30'],
    ['2026-10-01T02:00', '2026-09-30'],
    ['2027-01-01T04:00', '2026-12-31'],
  ])('%s Tashkent is the trading day %s, as on the server', (local, key) => {
    expect(tradingDayKey(at(local))).toBe(key);
  });
});

describe('the rest of the helpers', () => {
  it('puts 02:00 on 1 October in September', () => {
    expect(tradingMonthKey(at('2026-10-01T02:00'))).toBe('2026-09');
  });

  it('shifts day keys across months and years', () => {
    expect([shiftDayKey('2026-03-01', -1), shiftDayKey('2026-12-31', 1)]).toEqual(['2026-02-28', '2027-01-01']);
  });

  it('treats 23:00 and the 04:00 after it as one trading day', () => {
    expect(isSameTradingDay('2026-09-29T18:00:00.000Z', at('2026-09-30T04:00'))).toBe(true);
    expect(isSameTradingDay(at('2026-09-30T04:59'), at('2026-09-30T05:00'))).toBe(false);
  });
});

describe('presetRange at 02:00 on Thursday 1 October (trading day Wednesday 30 September)', () => {
  const now = at('2026-10-01T02:00');
  it.each([
    ['today', '2026-09-30', '2026-09-30'],
    ['yesterday', '2026-09-29', '2026-09-29'],
    ['this-week', '2026-09-28', '2026-09-30'],
    ['last-week', '2026-09-21', '2026-09-27'],
    ['this-month', '2026-09-01', '2026-09-30'],
    ['last-month', '2026-08-01', '2026-08-31'],
    ['last-30', '2026-09-01', '2026-09-30'],
  ] as const)('%s runs from %s to %s', (preset, from, to) => {
    expect(presetRange(preset, now)).toEqual({ from, to });
  });
});

describe('presetRange from 05:00 on 1 October', () => {
  it('starts October', () => {
    const now = at('2026-10-01T05:00');
    expect({
      today: presetRange('today', now),
      week: presetRange('this-week', now),
      month: presetRange('this-month', now),
      last: presetRange('last-month', now),
    }).toEqual({
      today: { from: '2026-10-01', to: '2026-10-01' },
      week: { from: '2026-09-28', to: '2026-10-01' },
      month: { from: '2026-10-01', to: '2026-10-01' },
      last: { from: '2026-09-01', to: '2026-09-30' },
    });
  });
});

describe('nightNote', () => {
  it('names the evening between 00:00 and 05:00, and is silent otherwise', () => {
    expect([
      nightNote(at('2026-10-01T00:00')),
      nightNote(at('2026-10-01T02:00')),
      nightNote(at('2026-10-01T05:00')),
      nightNote(at('2026-09-30T23:59')),
    ]).toEqual([
      '05:00 gacha savdo 30.09 kuniga yoziladi',
      '05:00 gacha savdo 30.09 kuniga yoziladi',
      null,
      null,
    ]);
  });

  it('is shown only while the picked date is the current trading day', () => {
    const night = at('2026-10-01T02:00'); // the trading day is 30.09
    expect([
      nightNote(night, '2026-09-30'),
      nightNote(night, '2026-09-29'),
      nightNote(night, '2026-10-01'),
    ]).toEqual(['05:00 gacha savdo 30.09 kuniga yoziladi', null, null]);
  });
});

describe('isCurrentTradingMonth', () => {
  it('is true only for the month the trading day is in', () => {
    const now = at('2026-10-15T12:00');
    expect([isCurrentTradingMonth('2026-10', now), isCurrentTradingMonth('2026-09', now), isCurrentTradingMonth('2026-11', now), isCurrentTradingMonth('2025-10', now)])
      .toEqual([true, false, false, false]);
  });

  it('follows the 05:00 start: before it, the last night still belongs to the earlier month', () => {
    expect(isCurrentTradingMonth('2026-09', at('2026-10-01T02:00'))).toBe(true);
    expect(isCurrentTradingMonth('2026-10', at('2026-10-01T02:00'))).toBe(false);
    expect(isCurrentTradingMonth('2026-10', at('2026-10-01T05:00'))).toBe(true);
  });
});

describe('dayWord', () => {
  it('says Bugungi for the current trading day and Shu kungi for any other picked day', () => {
    expect(dayWord('2026-11-02', '2026-11-02')).toBe('Bugungi');
    expect(dayWord('2026-11-01', '2026-11-02')).toBe('Shu kungi');
    expect(dayWord('2026-11-03', '2026-11-02')).toBe('Shu kungi');
  });
});
