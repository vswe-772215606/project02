import { describe, expect, it } from 'vitest';
import {
  buildExpenseBody,
  KIND_NOT_PICKED,
  correctionNotice,
  expenseFormLayout,
  EXPENSE_HINTS,
  formatDayKey,
  isKeldiPayment,
  latestCorrectableDay,
  pickedDay,
  afterUndoRefusal,
  undoChoice,
  undoWording,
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
  const item = { status: 'ACTIVE' as const, repayable: false, tradingDay: '2026-10-01', needsCorrection: false };
  it("today's entry, no count since, is undone plainly", () => {
    expect(undoChoice(item, '2026-10-01')).toEqual({ allowed: true, correction: null });
  });
  it("the server's needsCorrection decides: a past day's entry corrects that day", () => {
    expect(undoChoice({ ...item, tradingDay: '2026-09-28', needsCorrection: true }, '2026-10-01')).toEqual({
      allowed: true,
      correction: { kind: 'past', day: '2026-09-28' },
    });
  });
  it("an entry of today made before today's count corrects today's count", () => {
    expect(undoChoice({ ...item, needsCorrection: true }, '2026-10-01')).toEqual({
      allowed: true,
      correction: { kind: 'counted', day: '2026-10-01' },
    });
  });
  it('the server field wins over the dates: false stays a plain undo even for an earlier day', () => {
    expect(undoChoice({ ...item, tradingDay: '2026-09-28', needsCorrection: false }, '2026-10-01')).toEqual({ allowed: true, correction: null });
  });
  it('only when the field is absent does an earlier day fall back to a past-day correction', () => {
    const { needsCorrection: _omit, ...bare } = item;
    expect(undoChoice({ ...bare, tradingDay: '2026-09-28' }, '2026-10-01')).toEqual({ allowed: true, correction: { kind: 'past', day: '2026-09-28' } });
    expect(undoChoice(bare, '2026-10-01')).toEqual({ allowed: true, correction: null });
  });
  it('an avans is not undone here', () => {
    expect(undoChoice({ ...item, repayable: true }, '2026-10-01')).toEqual({ allowed: false });
  });
  it('an entry already undone, or a reversal row, is not undone again', () => {
    expect(undoChoice({ ...item, status: 'REVERSED' }, '2026-10-01')).toEqual({ allowed: false });
    expect(undoChoice({ ...item, status: 'REVERSAL' }, '2026-10-01')).toEqual({ allowed: false });
  });
});

describe('undoWording', () => {
  it('a plain undo has no notice and sends no flag', () => {
    expect(undoWording(null)).toEqual({ notice: null, button: 'Bekor qilish', flag: false });
  });
  it('a past day names the day', () => {
    expect(undoWording({ kind: 'past', day: '2026-09-30' })).toEqual({
      notice: "Bu 30.09.2026 kunini tuzatadi: o'sha kunning foydasi qayta hisoblanadi va egasiga xabar boradi.",
      button: 'Tuzatib bekor qilish',
      flag: true,
    });
  });
  it("an entry before today's count says so", () => {
    expect(undoWording({ kind: 'counted', day: '2026-10-01' })).toEqual({
      notice: "Bu yozuv bugungi kassa sanog'idan oldin kiritilgan. Bekor qilish tuzatish sifatida yoziladi va egasiga xabar boradi.",
      button: 'Tuzatib bekor qilish',
      flag: true,
    });
  });
});

describe('afterUndoRefusal', () => {
  const err = (code: string, message = 'x') => Object.assign(new Error(message), { code });
  it("a PAST_DAY_NEEDS_CORRECTION refusal of a plain undo (the count happened meanwhile) turns it into a correction to confirm again", () => {
    expect(afterUndoRefusal(null, '2026-10-01', err('PAST_DAY_NEEDS_CORRECTION'))).toEqual({
      correction: { kind: 'counted', day: '2026-10-01' },
      message: null,
    });
  });
  it('the same refusal of a flagged undo is shown as it is', () => {
    expect(afterUndoRefusal({ kind: 'past', day: '2026-09-30' }, '2026-09-30', err('PAST_DAY_NEEDS_CORRECTION', 'boom'))).toEqual({
      correction: { kind: 'past', day: '2026-09-30' },
      message: 'boom',
    });
  });
  it('any other error keeps the state and shows its message', () => {
    expect(afterUndoRefusal(null, '2026-10-01', err('EXPENSE_ALREADY_REVERSED', 'Allaqachon'))).toEqual({ correction: null, message: 'Allaqachon' });
  });
  it('an empty message falls back to the generic one', () => {
    expect(afterUndoRefusal(null, '2026-10-01', err('X', ''))).toEqual({ correction: null, message: "Chiqimni bekor qilib bo'lmadi" });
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

describe('the kind of a Chiqim is chosen, never assumed', () => {
  const base = { amount: '50000', reason: 'Tovuqqa', note: '', repayable: false, day: { type: 'today' } as const, today: '2026-12-03' };

  it('refuses to save until a kind is picked', () => {
    expect(buildExpenseBody({ ...base, kind: null })).toEqual({ ok: false, error: KIND_NOT_PICKED });
  });

  it('shows what each kind means while none is picked', () => {
    const rows = expenseFormLayout({ kind: null, method: 'CASH', day: { type: 'today' }, repayable: false }).rows;
    expect(rows.find((r) => r.id === 'kind')?.hint).toBe(EXPENSE_HINTS.pick);
    expect(rows.some((r) => r.id === 'repayable')).toBe(false);
  });

  it("sends the owner's cash as its own kind, never as an avans", () => {
    const built = buildExpenseBody({ ...base, kind: 'OWNER_DRAW', repayable: true });
    expect(built.ok && [built.body.kind, built.body.repayable]).toEqual(['OWNER_DRAW', false]);
  });

  it("says under Egasi oldi that it leaves the till and is not a cost, and offers no avans box", () => {
    const rows = expenseFormLayout({ kind: 'OWNER_DRAW', method: 'CASH', day: { type: 'today' }, repayable: false }).rows;
    expect(rows.find((r) => r.id === 'kind')?.hint).toBe(EXPENSE_HINTS.owner);
    expect(rows.some((r) => r.id === 'repayable')).toBe(false);
  });
});
