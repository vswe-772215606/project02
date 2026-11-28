import { describe, expect, it } from 'vitest';
import { closeBlockLines, correctionLines, countChangeLines, afterCountLines, LATE_CHANGE_HEADER, REPLACED_HEADER, UNCLOSED_HEADER } from './day-close-message';

/*
 * Hand-worked day: 200 000 in the till in the morning, 110 000 naqd in, 40 000
 * naqd out -> Kutilgan 200 000 + 110 000 - 40 000 = 270 000. Counted 250 000 ->
 * Farq 250 000 - 270 000 = -20 000 (kam). Left for tomorrow 100 000 -> handed to
 * the owner 250 000 - 100 000 = 150 000. Waiters still owed 35 000.
 */
describe('closeBlockLines', () => {
  it('closeBlockLines: the close as the owner reads it', () => {
    expect(closeBlockLines({
      closedAt: '23:10', closedBy: 'Admin', span: "28.09 23:10 — 29.09 23:05", expectedAtClose: null,
      opening: 200000, cashIn: 110000, cashOut: 40000, expected: 270000, counted: 250000,
      diff: -20000, carryOver: 100000, handedOver: 150000, unpaidService: 35000,
    })).toEqual([
      '━━━━━━━━━━━━━━━━━━━━',
      '<b>Kun yopildi</b> — 23:10, Admin',
      "  Sanoq oralig'i: 28.09 23:10 — 29.09 23:05",
      "  Ertalab kassada: <b>200 000</b> so'm",
      "  Oraliqdagi naqd kirim: <b>110 000</b> so'm",
      "  Oraliqdagi naqd chiqim: <b>40 000</b> so'm",
      "  Kutilgan: <b>270 000</b> so'm",
      "  Sanaldi: <b>250 000</b> so'm",
      "  Farq: <b>-20 000</b> so'm (kam)",
      "  Ertaga qoladi: <b>100 000</b> so'm",
      "  Egasiga berildi: <b>150 000</b> so'm",
      "  Ofitsiantlar qoldig'i: <b>35 000</b> so'm",
    ]);
  });

  it("closeBlockLines: the span is always the first line after the title; a surplus says ortiqcha; no Qoldiq line at 0", () => {
    const lines = closeBlockLines({
      closedAt: '23:00', closedBy: 'Admin', span: '28.09 23:00 — 01.10 23:00', expectedAtClose: null,
      opening: 48000, cashIn: 143000, cashOut: 0, expected: 191000, counted: 192000,
      diff: 1000, carryOver: 92000, handedOver: 100000, unpaidService: 0,
    });
    expect(lines[2]).toBe("  Sanoq oralig'i: 28.09 23:00 — 01.10 23:00");
    expect(lines.join('\n')).not.toContain('Davr');
    expect(lines).toContain("  Farq: <b>1 000</b> so'm (ortiqcha)");
    expect(lines.some((l) => l.includes('qoldig'))).toBe(false);
  });

  it('an exact count prints Farq 0 with no verdict and never -0', () => {
    // 100 000 + 76 000 - 25 000 = 151 000 expected; counted 151 000.
    const lines = closeBlockLines({
      closedAt: '22:45', closedBy: 'Admin', span: '29.09 05:00 — 29.09 22:45', expectedAtClose: null,
      opening: 100000, cashIn: 76000, cashOut: 25000, expected: 151000, counted: 151000,
      diff: -0, carryOver: 51000, handedOver: 100000, unpaidService: 0,
    });
    expect(lines).toContain("  Farq: <b>0</b> so'm");
    expect(lines.join('\n')).not.toMatch(/-0|--/);
  });

  it('a close whose live figures moved ends with the Kutilgan the count stored', () => {
    const lines = closeBlockLines({
      closedAt: '23:00', closedBy: 'Admin', span: '29.09 05:00 — 29.09 23:00', expectedAtClose: 145000,
      opening: 100000, cashIn: 50000, cashOut: 0, expected: 150000, counted: 140000,
      diff: -10000, carryOver: 40000, handedOver: 100000, unpaidService: 35000,
    });
    expect(lines.at(-1)).toBe("  Tuzatilgan: sanoqdagi Kutilgan <b>145 000</b> so'm edi");
    expect(lines.at(-2)).toBe("  Ofitsiantlar qoldig'i: <b>35 000</b> so'm");
  });

  it('escapes the name of whoever closed', () => {
    const lines = closeBlockLines({
      closedAt: '23:00', closedBy: '<b>Ali</b> & co', span: '29.09 05:00 — 29.09 23:00', expectedAtClose: null,
      opening: 0, cashIn: 0, cashOut: 0, expected: 0, counted: 0,
      diff: 0, carryOver: 0, handedOver: 0, unpaidService: 0,
    });
    expect(lines[1]).toBe('<b>Kun yopildi</b> — 23:00, &lt;b&gt;Ali&lt;/b&gt; &amp; co');
  });

  it('the two headers', () => {
    expect(REPLACED_HEADER).toBe("<b>Yangilangan hisobot — avvalgisi o'rniga</b>");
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

describe('afterCountLines', () => {
  it('names the window after the count and prints the ledger figures as given', () => {
    expect(afterCountLines({ from: '23:10', kirimNaqd: '8000', kirimKarta: '12500', chiqimNaqd: '3000', closedCount: 2 })).toEqual([
      '<b>Sanoqdan keyin (23:10 dan 05:00 gacha)</b>',
      "  Kirim naqd: <b>8 000</b> so'm",
      "  Kirim karta: <b>12 500</b> so'm",
      "  Chiqim naqd: <b>3 000</b> so'm",
      '  Yopilgan buyurtmalar: <b>2</b> ta',
    ]);
  });
});

describe('correctionLines (K4: the day report names its corrections)', () => {
  it('no corrections: no line', () => {
    expect(correctionLines({ total: 0, notDelivered: 0 })).toEqual([]);
  });
  it('corrections that all reached the owner: one line', () => {
    expect(correctionLines({ total: 2, notDelivered: 0 })).toEqual(['Tuzatishlar: 2 ta']);
  });
  it('some did not reach the owner: the second line says how many', () => {
    expect(correctionLines({ total: 3, notDelivered: 1 })).toEqual(['Tuzatishlar: 3 ta', 'Shundan egasiga yetib bormagan: 1 ta']);
  });
});
