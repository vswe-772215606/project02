import { describe, expect, it } from 'vitest';
import { closeBlockLines, countChangeLines, LATE_CHANGE_HEADER, UNCLOSED_HEADER } from './day-close-message';

/*
 * Hand-worked day: 200 000 in the till in the morning, 110 000 naqd in, 40 000
 * naqd out -> Kutilgan 200 000 + 110 000 - 40 000 = 270 000. Counted 250 000 ->
 * Farq 250 000 - 270 000 = -20 000 (kam). Left for tomorrow 100 000 -> handed to
 * the owner 250 000 - 100 000 = 150 000. Waiters still owed 35 000.
 */
describe('closeBlockLines', () => {
  it('closeBlockLines: the close as the owner reads it', () => {
    expect(closeBlockLines({
      closedAt: '23:10', closedBy: 'Admin', windowFrom: null,
      opening: 200000, cashIn: 110000, cashOut: 40000, expected: 270000, counted: 250000,
      diff: -20000, carryOver: 100000, handedOver: 150000, unpaidService: 35000,
    })).toEqual([
      '━━━━━━━━━━━━━━━━━━━━',
      '<b>Kun yopildi</b> — 23:10, Admin',
      "  Ertalab kassada: <b>200 000</b> so'm",
      "  Naqd kirim: <b>110 000</b> so'm",
      "  Naqd chiqim: <b>40 000</b> so'm",
      "  Kutilgan: <b>270 000</b> so'm",
      "  Sanaldi: <b>250 000</b> so'm",
      "  Farq: <b>-20 000</b> so'm (kam)",
      "  Ertaga qoladi: <b>100 000</b> so'm",
      "  Egasiga berildi: <b>150 000</b> so'm",
      "  Ofitsiantlar qoldig'i: <b>35 000</b> so'm",
    ]);
  });

  it('closeBlockLines: a window over several days says so; a surplus says ortiqcha; no Qoldiq line at 0', () => {
    const lines = closeBlockLines({
      closedAt: '23:00', closedBy: 'Admin', windowFrom: '28.09.2026 23:00 — 01.10.2026 23:00',
      opening: 48000, cashIn: 143000, cashOut: 0, expected: 191000, counted: 192000,
      diff: 1000, carryOver: 92000, handedOver: 100000, unpaidService: 0,
    });
    expect(lines[2]).toBe('  Davr: 28.09.2026 23:00 — 01.10.2026 23:00');
    expect(lines).toContain("  Farq: <b>1 000</b> so'm (ortiqcha)");
    expect(lines.some((l) => l.includes('qoldig'))).toBe(false);
  });

  it('an exact count prints Farq 0 with no verdict and never -0', () => {
    // 100 000 + 76 000 - 25 000 = 151 000 expected; counted 151 000.
    const lines = closeBlockLines({
      closedAt: '22:45', closedBy: 'Admin', windowFrom: null,
      opening: 100000, cashIn: 76000, cashOut: 25000, expected: 151000, counted: 151000,
      diff: -0, carryOver: 51000, handedOver: 100000, unpaidService: 0,
    });
    expect(lines).toContain("  Farq: <b>0</b> so'm");
    expect(lines.join('\n')).not.toMatch(/-0|--/);
  });

  it('escapes the name of whoever closed', () => {
    const lines = closeBlockLines({
      closedAt: '23:00', closedBy: '<b>Ali</b> & co', windowFrom: null,
      opening: 0, cashIn: 0, cashOut: 0, expected: 0, counted: 0,
      diff: 0, carryOver: 0, handedOver: 0, unpaidService: 0,
    });
    expect(lines[1]).toBe('<b>Kun yopildi</b> — 23:00, &lt;b&gt;Ali&lt;/b&gt; &amp; co');
  });

  it('the two headers', () => {
    expect(UNCLOSED_HEADER).toBe('<b>Kun yopilmadi</b> — kassa sanalmadi');
    expect(LATE_CHANGE_HEADER).toBe("<b>Kun yopilgandan keyin o'zgardi</b>");
  });
});

describe('countChangeLines', () => {
  it('names only the figures that changed', () => {
    expect(countChangeLines(
      { counted: 151000, diff: 0, carryOver: 51000, handedOver: 100000 },
      { counted: 150000, diff: -1000, carryOver: 50000, handedOver: 100000 },
    )).toEqual([
      "Sanaldi: <b>151 000</b> → <b>150 000</b> so'm",
      "Farq: <b>0</b> → <b>-1 000</b> so'm (Kam)",
      "Ertaga qoladi: <b>51 000</b> → <b>50 000</b> so'm",
    ]);
  });

  it('the Farq verdict is the screen\'s word for the figure AFTER: Kam, Ortiqcha, To\'g\'ri', () => {
    const f = { counted: 100, diff: 0, carryOver: 0, handedOver: 100 };
    expect(countChangeLines(f, { ...f, diff: 10 })).toEqual(["Farq: <b>0</b> → <b>10</b> so'm (Ortiqcha)"]);
    expect(countChangeLines({ ...f, diff: -5 }, f)).toEqual(["Farq: <b>-5</b> → <b>0</b> so'm (To'g'ri)"]);
  });

  it('a changed Ertalab kassada is shown with the Kutilgan it moved, so the owner sees why Farq moved', () => {
    expect(countChangeLines(
      { opening: 200000, expected: 270000, counted: 250000, diff: -20000, carryOver: 100000, handedOver: 150000 },
      { opening: 210000, expected: 280000, counted: 250000, diff: -30000, carryOver: 100000, handedOver: 150000 },
    )).toEqual([
      "Ertalab kassada: <b>200 000</b> → <b>210 000</b> so'm",
      "Kutilgan: <b>270 000</b> → <b>280 000</b> so'm",
      "Farq: <b>-20 000</b> → <b>-30 000</b> so'm (Kam)",
    ]);
  });
});
