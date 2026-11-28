import { describe, expect, it } from 'vitest';
import { formatDayCorrection } from './day-correction-message';

const base = { tradingDay: '2026-09-30', what: "Chiqim qo'shildi: Gaz — 30 000 so'm", actorName: 'Admin', isToday: false };

describe('formatDayCorrection', () => {
  it('names the day, what, who, and profit before and after', () => {
    expect(formatDayCorrection({ ...base, before: { profit: '30000' }, after: { profit: '0' } })).toBe(
      "<b>O'tgan kun tuzatildi</b>\nKun: 30.09.2026\nNima: Chiqim qo'shildi: Gaz — 30 000 so'm\nKim: Admin\nFoyda: 30 000 → 0 so'm",
    );
  });

  it('shows a loss with its minus sign', () => {
    expect(formatDayCorrection({ ...base, before: { profit: '80000' }, after: { profit: '-220000' } }))
      .toContain("Foyda: 80 000 → -220 000 so'm");
  });

  it('shows the "after" figure as unknown when it could not be read', () => {
    expect(formatDayCorrection({ ...base, before: { profit: '30000' }, after: null })).toBe(
      "<b>O'tgan kun tuzatildi</b>\nKun: 30.09.2026\nNima: Chiqim qo'shildi: Gaz — 30 000 so'm\nKim: Admin\nFoyda: 30 000 → noma'lum",
    );
  });

  it('escapes what the operator typed, because the message is sent as HTML', () => {
    const text = formatDayCorrection({ ...base, what: 'Gaz <balon> & suv', actorName: 'A<b>', before: { profit: '0' }, after: { profit: '0' } });
    expect(text).toContain('Nima: Gaz &lt;balon&gt; &amp; suv');
    expect(text).toContain('Kim: A&lt;b&gt;');
  });

  it('adds Kutilgan and Farq only when both sides carry them (day close, P5)', () => {
    const text = formatDayCorrection({
      ...base,
      before: { profit: '30000', expected: '500000', difference: '-20000' },
      after: { profit: '0', expected: '470000', difference: '10000' },
    });
    expect(text.split('\n').slice(-2)).toEqual(["Kutilgan: 500 000 → 470 000 so'm", "Farq: -20 000 → 10 000 so'm (Ortiqcha)"]);
    expect(formatDayCorrection({ ...base, before: { profit: '1' }, after: { profit: '1', expected: '5' } })).not.toContain('Kutilgan');
  });

  it("names today's count when the corrected day is today", () => {
    const text = formatDayCorrection({ ...base, tradingDay: '2026-10-01', isToday: true, before: { profit: '30000' }, after: { profit: '0' } });
    expect(text.split('\n')[0]).toBe('<b>Bugungi sanoq tuzatildi</b>');
    expect(text).toContain('Kun: 01.10.2026');
    expect(text).not.toContain("O'tgan kun");
  });
  it("keeps O'tgan kun for a past day", () => {
    expect(formatDayCorrection({ ...base, before: { profit: '1' }, after: { profit: '1' } }).split('\n')[0]).toBe("<b>O'tgan kun tuzatildi</b>");
  });

  it("names the count's own day when it is not the corrected day (a day split by a count)", () => {
    const text = formatDayCorrection({
      ...base,
      before: { profit: '1', expected: '95000', difference: '0', countDay: '2026-09-29' },
      after: { profit: '2', expected: '100000', difference: '-5000', countDay: '2026-09-29' },
    });
    expect(text.split('\n').slice(-3)).toEqual(["Sanoq kuni: 29.09.2026", "Kutilgan: 95 000 → 100 000 so'm", "Farq: 0 → -5 000 so'm (Kam)"]);
  });
  it('leaves the line out when the count is of the corrected day', () => {
    expect(formatDayCorrection({ ...base, before: { profit: '1', expected: '5', difference: '0', countDay: '2026-09-30' }, after: { profit: '1', expected: '6', difference: '1', countDay: '2026-09-30' } }))
      .not.toContain('Sanoq kuni');
  });
});
