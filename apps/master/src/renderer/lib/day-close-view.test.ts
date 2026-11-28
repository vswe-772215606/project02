import { describe, expect, it } from 'vitest';
import { closeHeadLine, closeInputError, closeView, closedByLine, closesDayLine, correctionBody, farqText, followToday, leaveStep, LEAVE_WARNING, reportLine, WINDOW_CASH_LABELS } from './day-close-view';

const base = { opening: 200000, typedOpening: null, movement: 70000, counted: 250000, countedTyped: true, carryOver: 100000 };

describe('closeView', () => {
  it('a shortage', () => {
    expect(closeView(base)).toEqual({ expected: 270000, diff: -20000, diffWord: 'Kam', tone: 'owed', handedOver: 150000, shortage: true, error: null, canClose: true });
  });
  it('a first close takes the typed Ertalab kassada', () => {
    expect(closeView({ ...base, opening: null, typedOpening: 200000 }).expected).toBe(270000);
  });
  it("Farq 0 is To'g'ri", () => {
    expect(closeView({ ...base, counted: 270000 })).toMatchObject({ diff: 0, diffWord: "To'g'ri", tone: 'settled', shortage: false });
  });
  it('a surplus is Ortiqcha', () => {
    expect(closeView({ ...base, counted: 280000 })).toMatchObject({ diff: 10000, diffWord: 'Ortiqcha', tone: 'live' });
  });
  it('nothing typed yet cannot close', () => {
    expect(closeView({ ...base, counted: 0, countedTyped: false })).toMatchObject({ canClose: false, error: null });
  });
  it('leaving more than was counted cannot close', () => {
    expect(closeView({ ...base, carryOver: 260000 })).toMatchObject({
      canClose: false, error: "Ertaga qoladigan pul sanalgan puldan ko'p bo'lishi mumkin emas",
    });
  });
  it('0 counted, once typed, is a count', () => {
    expect(closeView({ ...base, counted: 0, carryOver: 0 })).toMatchObject({ diff: -270000, canClose: true, handedOver: 0 });
  });
  it('a first close with no Ertalab kassada typed cannot close and says why', () => {
    expect(closeView({ ...base, opening: null, typedOpening: null })).toMatchObject({
      expected: null, diff: null, canClose: false, error: "Birinchi yopish: ertalab kassada bo'lgan pulni kiriting",
    });
  });
  it('Kutilgan may be below zero', () => {
    expect(closeView({ ...base, movement: -300000, counted: 0, carryOver: 0 })).toMatchObject({ expected: -100000, diff: 100000, tone: 'live' });
  });
});

describe('closeInputError (the server\'s words)', () => {
  it('mirrors the three refusals', () => {
    expect(closeInputError({ counted: 1, carryOver: 0, firstClose: true })).toBe("Birinchi yopish: ertalab kassada bo'lgan pulni kiriting");
    expect(closeInputError({ counted: 1, carryOver: 0, opening: 5, firstClose: false })).toBe('Ertalab kassada oldingi yopishdan olinadi');
    expect(closeInputError({ counted: 1, carryOver: 2, firstClose: false })).toBe("Ertaga qoladigan pul sanalgan puldan ko'p bo'lishi mumkin emas");
    expect(closeInputError({ counted: 2, carryOver: 2, firstClose: false })).toBeNull();
  });
});

describe('how a saved close reads', () => {
  it('Farq with its word', () => {
    expect(farqText(-20000)).toBe('-20\u00a0000 · Kam');
    expect(farqText(0)).toBe("0 · To'g'ri");
    expect(farqText(10000)).toBe('+10\u00a0000 · Ortiqcha');
  });
  it('the head line', () => {
    expect(closeHeadLine('2026-09-29', false)).toBe('29.09.2026 · oldingi sanoqdan beri');
    expect(closeHeadLine('2026-09-29', true)).toBe('29.09.2026 · kun boshidan');
  });
  it('the report line: the record wins, OFF only when the close just said so', () => {
    expect(reportLine('2026-09-29T18:10:00Z')).toBe('Hisobot egasiga yuborildi');
    expect(reportLine(null, 'OFF')).toBe("Hisobot yuborilmaydi: Telegram sozlanmagan yoki o'chirilgan");
    expect(reportLine(null, 'BOT_OFF')).toBe('Hisobot hali yuborilmadi — 05:00 dan keyin qayta yuboriladi');
    expect(reportLine(null)).toBe('Hisobot hali yuborilmadi — 05:00 dan keyin qayta yuboriladi');
  });
  it('who and when', () => {
    expect(closedByLine('x', 'Admin', () => '29.09.2026 23:10')).toBe('23:10 · Admin');
  });
});

describe('closesDayLine (a morning count of a forgotten night)', () => {
  it('names the previous day when the close is not of today', () => {
    expect(closesDayLine('2026-11-29', '2026-11-28')).toBe("Kechagi kun (28.11) yopiladi — tungi sanoq qilinmagan");
  });
  it('says nothing when the close is of today', () => {
    expect(closesDayLine('2026-11-29', '2026-11-29')).toBeNull();
  });
});

describe('followToday (Kunlik moliya across 05:00)', () => {
  it('a screen showing today follows the trading day when it rolls over', () => {
    expect(followToday({ picked: '2026-11-28', lastToday: '2026-11-28', today: '2026-11-29' })).toBe('2026-11-29');
  });
  it('a date the admin picked stays', () => {
    expect(followToday({ picked: '2026-11-20', lastToday: '2026-11-28', today: '2026-11-29' })).toBe('2026-11-20');
  });
  it('nothing moves while the day is the same', () => {
    expect(followToday({ picked: '2026-11-28', lastToday: '2026-11-28', today: '2026-11-28' })).toBe('2026-11-28');
  });
});

describe('correctionBody (K7: what Sanoqni tuzatish sends)', () => {
  it('a first close sends the retyped Ertalab kassada', () => {
    expect(correctionBody({ counted: 250000, carryOver: 100000, firstClose: true, typedOpening: 180000 }))
      .toEqual({ counted: 250000, carryOver: 100000, opening: 180000 });
  });
  it('a later close never sends one (it is the previous Ertaga qoladi)', () => {
    expect(correctionBody({ counted: 250000, carryOver: 100000, firstClose: false, typedOpening: 180000 }))
      .toEqual({ counted: 250000, carryOver: 100000 });
  });
});

describe('WINDOW_CASH_LABELS (K10: the count window is never named like the day)', () => {
  it('are the Telegram report\'s words, and never the Kassa panel\'s Kirim (naqd) / Chiqim (naqd)', () => {
    expect(WINDOW_CASH_LABELS).toEqual({ cashIn: 'Oraliqdagi naqd kirim', cashOut: 'Oraliqdagi naqd chiqim' });
  });
});

describe('leaveStep (K11: Escape and Bekor qilish never throw a typed count away at once)', () => {
  it('nothing typed: the first Escape leaves', () => {
    expect(leaveStep({ typed: false, warned: false })).toEqual({ leave: true, warned: false });
  });
  it('something typed: the first Escape only warns', () => {
    expect(leaveStep({ typed: true, warned: false })).toEqual({ leave: false, warned: true });
  });
  it('the second Escape after the warning leaves', () => {
    expect(leaveStep({ typed: true, warned: true })).toEqual({ leave: true, warned: false });
  });
  it('the warning says what happens, in the given words', () => {
    expect(LEAVE_WARNING).toBe("Kiritilgan sonlar o'chadi. Chiqish uchun yana Esc bosing.");
  });
});
