import { describe, expect, it } from 'vitest';
import {
  buildExpenseBody,
  correctionNotice,
  expenseFormLayout,
  EXPENSE_HINTS,
  formatDayKey,
  isKeldiPayment,
  latestCorrectableDay,
  pickedDay,
  undoChoice,
} from './expense-form';
import { tradingDayKey } from './trading-day';

const today = '2026-10-01';
const f = {
  amount: '30000',
  reason: 'Gaz',
  note: '',
  kind: 'OPERATING' as const,
  repayable: false,
  day: { type: 'today' as const },
  today,
};

describe('buildExpenseBody', () => {
  it('today sends no date and no correction: the server stamps the moment', () => {
    expect(buildExpenseBody(f)).toEqual({
      ok: true,
      correctionDay: null,
      body: { amount: 30000, reason: 'Gaz', kind: 'OPERATING', repayable: false },
    });
  });
  it('a past day is noon of that day in Tashkent, flagged as a correction', () => {
    expect(buildExpenseBody({ ...f, day: { type: 'past', day: '2026-09-30' } })).toEqual({
      ok: true,
      correctionDay: '2026-09-30',
      body: {
        amount: 30000,
        reason: 'Gaz',
        kind: 'OPERATING',
        repayable: false,
        occurredAt: '2026-09-30T07:00:00.000Z',
        correction: true,
      },
    });
  });
  it("O'tgan kun with no day picked is not sent", () => {
    expect(buildExpenseBody({ ...f, day: { type: 'past', day: null } })).toEqual({
      ok: false,
      error: 'Qaysi kunni tuzatayotganingizni tanlang',
    });
  });
  it('today or a later day picked as "past" is refused', () => {
    const refused = { ok: false, error: "O'tgan kunni tanlang: bugun yoki kelgusi kun tuzatish emas" };
    expect(buildExpenseBody({ ...f, day: { type: 'past', day: today } })).toEqual(refused);
    expect(buildExpenseBody({ ...f, day: { type: 'past', day: '2026-10-02' } })).toEqual(refused);
  });
  it('Mahsulot xaridi is never repayable', () => {
    const r = buildExpenseBody({ ...f, kind: 'FOOD_PURCHASE', repayable: true });
    expect(r.ok && r.body.repayable).toBe(false);
    expect(r.ok && r.body.kind).toBe('FOOD_PURCHASE');
  });
  it("the amount is whole so'm above zero", () => {
    expect(buildExpenseBody({ ...f, amount: '' })).toEqual({ ok: false, error: "Summa va sababni to'ldiring" });
    expect(buildExpenseBody({ ...f, amount: '12500.5' })).toEqual({ ok: false, error: "Summa butun so'm bo'lsin" });
    expect(buildExpenseBody({ ...f, amount: '0' })).toEqual({ ok: false, error: "Summa 0 dan katta bo'lsin" });
  });
  it('the reason has at least 3 letters, as the server asks', () => {
    expect(buildExpenseBody({ ...f, reason: ' ab ' })).toEqual({ ok: false, error: 'Sababni kamida 3 harf bilan yozing' });
    expect(buildExpenseBody({ ...f, reason: '  ' })).toEqual({ ok: false, error: "Summa va sababni to'ldiring" });
  });
  it('a note is trimmed and dropped when empty', () => {
    const r = buildExpenseBody({ ...f, note: '  Bozor  ' });
    expect(r.ok && r.body.note).toBe('Bozor');
    const e = buildExpenseBody({ ...f, note: '   ' });
    expect(e.ok).toBe(true);
    if (e.ok) expect('note' in e.body).toBe(false);
  });
  it('the payment method is sent only when given', () => {
    const r = buildExpenseBody({ ...f, paymentMethod: 'CARD' });
    expect(r.ok && r.body.paymentMethod).toBe('CARD');
    const n = buildExpenseBody(f);
    expect(n.ok).toBe(true);
    if (n.ok) expect('paymentMethod' in n.body).toBe(false);
  });
});

describe('latestCorrectableDay', () => {
  it('is the day before today, across a month end', () => {
    expect(latestCorrectableDay('2026-10-01')).toBe('2026-09-30');
  });
  it('follows the trading day: at 04:59 today is still yesterday, at 05:00 it turns', () => {
    const before = tradingDayKey(new Date('2026-10-01T04:59:00+05:00'));
    const after = tradingDayKey(new Date('2026-10-01T05:00:00+05:00'));
    expect(latestCorrectableDay(before)).toBe('2026-09-29');
    expect(latestCorrectableDay(after)).toBe('2026-09-30');
  });
});

describe('what is asked and shown', () => {
  it('the picked day is null for today, an empty input and a non-day', () => {
    expect(pickedDay({ type: 'today' })).toBeNull();
    expect(pickedDay({ type: 'past', day: null })).toBeNull();
    expect(pickedDay({ type: 'past', day: '2026-09-30' })).toBe('2026-09-30');
  });
  it('a day key reads dd.mm.yyyy without the host time zone', () => {
    expect(formatDayKey('2026-09-30')).toBe('30.09.2026');
  });
  it('the notice asks for a day first, then names it', () => {
    expect(correctionNotice(null)).toBe("O'tgan kunni tuzatish. Kunni tanlang.");
    expect(correctionNotice('2026-09-30')).toBe(
      "O'tgan kunni tuzatish: 30.09.2026 kunining foydasi qayta hisoblanadi va egasiga Telegram xabar boradi.",
    );
  });
});

describe('undoChoice', () => {
  const item = { status: 'ACTIVE' as const, repayable: false, tradingDay: '2026-10-01' };
  it("today's entry is undone plainly", () => {
    expect(undoChoice(item, '2026-10-01')).toEqual({ allowed: true, correctionDay: null });
  });
  it("a past day's entry is undone as a correction of that day", () => {
    expect(undoChoice({ ...item, tradingDay: '2026-09-28' }, '2026-10-01')).toEqual({ allowed: true, correctionDay: '2026-09-28' });
  });
  it('an avans is not undone here', () => {
    expect(undoChoice({ ...item, repayable: true }, '2026-10-01')).toEqual({ allowed: false });
  });
  it('an entry already undone, or a reversal row, is not undone again', () => {
    expect(undoChoice({ ...item, status: 'REVERSED' }, '2026-10-01')).toEqual({ allowed: false });
    expect(undoChoice({ ...item, status: 'REVERSAL' }, '2026-10-01')).toEqual({ allowed: false });
  });
  it('the day turns at 05:00, not at midnight', () => {
    const e = { ...item, tradingDay: '2026-09-30' };
    expect(undoChoice(e, tradingDayKey(new Date('2026-10-01T04:59:00+05:00')))).toEqual({ allowed: true, correctionDay: null });
    expect(undoChoice(e, tradingDayKey(new Date('2026-10-01T05:00:00+05:00')))).toEqual({ allowed: true, correctionDay: '2026-09-30' });
  });
});

describe('isKeldiPayment', () => {
  it('follows the stock-entry flag the server sets, never the reason text', () => {
    expect(isKeldiPayment({ isKeldi: true })).toBe(true);
    expect(isKeldiPayment({ isKeldi: false })).toBe(false);
  });
  it('a Mahsulot xaridi typed "Keldi: Somsa" is not a Keldi unless the server says so', () => {
    expect(isKeldiPayment({ isKeldi: false, isFoodPurchase: true, reason: 'Keldi: Somsa' } as { isKeldi: boolean })).toBe(false);
    expect(isKeldiPayment({ isKeldi: true, isFoodPurchase: true, reason: 'Somsa (nom o\'zgargan)' } as { isKeldi: boolean })).toBe(true);
  });
});

describe('expenseFormLayout: which rows and hints show', () => {
  const base = { kind: 'OPERATING' as const, method: 'CASH' as const, day: { type: 'today' as const }, repayable: false };
  const ids = (l: ReturnType<typeof expenseFormLayout>) => l.rows.map((r) => r.id);
  const hints = (l: ReturnType<typeof expenseFormLayout>) => l.rows.filter((r) => r.hint).map((r) => [r.id, r.hint]);

  it('the day choice is the first row, above Summa, in every combination', () => {
    for (const kind of ['OPERATING', 'FOOD_PURCHASE'] as const)
      for (const method of ['CASH', 'CARD'] as const)
        for (const day of [{ type: 'today' as const }, { type: 'past' as const, day: null }])
          expect(ids(expenseFormLayout({ ...base, kind, method, day }))[0]).toBe('day');
  });
  it('the default (Bugun, Xarajat, Naqd) is seven rows and no hint', () => {
    const l = expenseFormLayout(base);
    expect(ids(l)).toEqual(['day', 'amount', 'reason', 'note', 'kind', 'method', 'repayable']);
    expect(hints(l)).toEqual([]);
    expect(l.correction).toBe(false);
  });
  it('Mahsulot xaridi: one hint line under Turi and no Qaytariladi row', () => {
    const l = expenseFormLayout({ ...base, kind: 'FOOD_PURCHASE' });
    expect(ids(l)).toEqual(['day', 'amount', 'reason', 'note', 'kind', 'method']);
    expect(hints(l)).toEqual([['kind', 'Kassadan chiqadi, foydadan ikkinchi marta ayrilmaydi']]);
  });
  it('Karta: one hint line under Tolov', () => {
    expect(hints(expenseFormLayout({ ...base, method: 'CARD' }))).toEqual([['method', EXPENSE_HINTS.card]]);
  });
  it('the Qaytariladi explanation shows only once it is ticked', () => {
    expect(hints(expenseFormLayout({ ...base, repayable: true }))).toEqual([['repayable', EXPENSE_HINTS.repayable]]);
  });
  it("O'tgan kun moves the date and the notice out of the rows, above the footer", () => {
    const l = expenseFormLayout({ ...base, day: { type: 'past', day: '2026-09-30' } });
    expect(l.correction).toBe(true);
    expect(ids(l)).toEqual(['day', 'amount', 'reason', 'note', 'kind', 'method', 'repayable']);
    expect(ids(l)).not.toContain('date');
  });
  it("O'tgan kun + Mahsulot xaridi + Karta: six rows, two hints, correction block shown", () => {
    const l = expenseFormLayout({ kind: 'FOOD_PURCHASE', method: 'CARD', day: { type: 'past', day: null }, repayable: true });
    expect(ids(l)).toEqual(['day', 'amount', 'reason', 'note', 'kind', 'method']);
    expect(hints(l).map((h) => h[0])).toEqual(['kind', 'method']);
    expect(l.correction).toBe(true);
  });
  it('every hint is one short line (at most 52 characters for the kind, 48 for the rest)', () => {
    expect(EXPENSE_HINTS.food.length).toBeLessThanOrEqual(52);
    expect(EXPENSE_HINTS.card.length).toBeLessThanOrEqual(48);
  });
});
