import { describe, expect, it } from 'vitest';

import type { DayMoney } from '@/api/reports';
import { MEAL_TABLE_HEAD, bugunFigures, drawerFigures, financeTiles, signedKassa, signedOut, xarajatSection, xizmatRow, chegirmaRow, foodPurchasesBlock, outTone, tannarxsizLine, type XarajatExpense } from './day-money-view';

const NB = '\u00a0';
// 07-day's day (money rules §3.9): Sotuv 165 000, Xizmat haqi 25 000, Tan narx 73 000, Kirim 180 000
// (naqd 130 000, karta 50 000), Chiqim 170 000 (all naqd), Xarajat 40 000, Kassa 130 000 - 170 000 = -40 000, Foyda 52 000.
const day: DayMoney = {
  sotuv: '165000', xizmatHaqi: '25000', tanNarx: '73000',
  kirim: { naqd: '130000', karta: '50000', jami: '180000' },
  chiqim: { naqd: '170000', karta: '0', jami: '170000' },
  xarajat: '40000', kassa: '-40000', foyda: '52000',
};

describe('bugunFigures', () => {
  it('reads the four words from the ledger, in order, with their notes', () => {
    expect(bugunFigures(day)).toEqual([
      { label: 'Sotuv', value: `165${NB}000`, note: `Xizmat haqi 25${NB}000 alohida` },
      { label: 'Kassa', value: `-40${NB}000`, note: 'Naqd: kirim − chiqim' },
      { label: 'Chiqim', value: `170${NB}000`, note: `Naqd 170${NB}000 · Karta 0` },
      { label: 'Foyda', value: `52${NB}000`, note: 'Sotuv − Tan narx − Xarajat' },
    ]);
  });

  it('shows a dash for every value while the ledger is loading', () => {
    expect(bugunFigures(undefined).map((f) => f.value)).toEqual(['—', '—', '—', '—']);
  });
});

describe('signedKassa', () => {
  it('puts + on zero and above and keeps the ASCII minus below', () => {
    expect([signedKassa('95000'), signedKassa('0'), signedKassa('-40000')]).toEqual([`+95${NB}000`, '+0', `-40${NB}000`]);
  });
});

describe('financeTiles', () => {
  it('leads with Sotuv, Tan narx, Xarajat and Foyda from money', () => {
    expect(financeTiles(day, 12)).toEqual([
      { label: 'Sotuv', value: `165${NB}000`, note: '12 ta porsiya' },
      { label: 'Tan narx', value: `73${NB}000`, note: 'Sotilgan ovqat tan narxi' },
      { label: 'Xarajat', value: `40${NB}000`, note: 'Mahsulot xaridi va ochiq avanssiz' },
      { label: 'Foyda', value: `52${NB}000`, note: 'Sotuv − Tan narx − Xarajat' },
    ]);
  });
});

describe('drawerFigures', () => {
  it('shows the server-sent parts of naqd Chiqim, which add up to it, and keeps Karta out of Kassa', () => {
    // 170 000 naqd Chiqim = Mahsulot xaridi 80 000 + Ofitsiantlarga berildi 0 + Boshqa 90 000.
    const f = drawerFigures(day, { cashOutNaqdIngredient: '80000', cashOutNaqdOther: '90000' }, '0');
    expect({ a: f.mahsulotXaridi, p: f.ofitsiantlarga, b: f.boshqa }).toEqual({ a: `-80${NB}000`, p: '0', b: `-90${NB}000` });
    expect(80000 + 0 + 90000).toBe(Number(day.chiqim.naqd));
    expect(f.kartaKirim).toBe(`50${NB}000`);
    expect(f.kartaChiqim).toBe('0');
    expect('kassa' in f).toBe(false);
  });
  it("gives cash the owner took a row of its own, and no row on a day without any", () => {
    // 170 000 naqd Chiqim = Mahsulot xaridi 80 000 + Egasi oldi 60 000 + Boshqa 30 000.
    const withDraw = drawerFigures(day, { cashOutNaqdIngredient: '80000', cashOutNaqdOther: '30000', cashOutNaqdOwner: '60000' }, '0');
    expect({ o: withDraw.egasiOldi, b: withDraw.boshqa }).toEqual({ o: `-60${NB}000`, b: `-30${NB}000` });
    expect(80000 + 60000 + 30000).toBe(Number(day.chiqim.naqd));
    expect(drawerFigures(day, { cashOutNaqdIngredient: '80000', cashOutNaqdOther: '90000', cashOutNaqdOwner: '0' }, '0').egasiOldi).toBeNull();
    // An older server sends no such field.
    expect(drawerFigures(day, { cashOutNaqdIngredient: '80000', cashOutNaqdOther: '90000' }, '0').egasiOldi).toBeNull();
  });
  it('does not derive Boshqa from a stock-entry figure: a Keldi undone the same day leaves Mahsulot xaridi 0 and Boshqa the whole naqd', () => {
    const f = drawerFigures({ ...day, chiqim: { naqd: '30000', karta: '0', jami: '30000' } }, { cashOutNaqdIngredient: '0', cashOutNaqdOther: '30000' }, '0');
    expect({ a: f.mahsulotXaridi, b: f.boshqa }).toEqual({ a: '0', b: `-30${NB}000` });
  });
});

describe('signedOut', () => {
  it('puts a minus before money paid out, and prints a quiet day as 0, never -0', () => {
    expect([signedOut('170000'), signedOut('0'), signedOut(0)]).toEqual([`-170${NB}000`, '0', '0']);
  });
  it('prints money that came back (a negative out) with +, never a doubled minus', () => {
    expect(signedOut('-20000')).toBe(`+20${NB}000`);
  });
});

describe('xizmatRow', () => {
  it("is the waiters' money under a short name, with the count in the sub-line; none without Xizmat haqi", () => {
    expect(xizmatRow({ qty: 5, amount: '25000' })).toEqual({ label: 'Xizmat haqi', sub: 'ofitsiantlarniki · 5 kishi', value: `25${NB}000` });
    expect(xizmatRow({ qty: 0, amount: '0' })).toBeNull();
  });
});

describe('chegirmaRow', () => {
  it('reads the payload discount so Ovqat jami - Chegirma = Sotuv; no row without a discount', () => {
    // 171 000 Ovqat jami - 6 000 Chegirma = 165 000 Sotuv (the day above).
    expect(chegirmaRow('6000')).toEqual({ label: 'Chegirma', sub: 'Sotuv = Ovqat jami − Chegirma', value: `-6${NB}000` });
    expect(171000 - 6000).toBe(Number(day.sotuv));
    expect(chegirmaRow('0')).toBeNull();
  });
});

describe('xarajatSection', () => {
  const wo = (kind: 'AVANS' | 'NASIYA', id: string, name: string, amount: string) =>
    ({ kind, id, name, reason: 'Topilmadi', amount, writtenOffAt: '2026-10-01T08:00:00.000Z', writtenOffByName: 'Admin' });
  let seq = 0;
  const exp = (o: Partial<XarajatExpense> & { amount: string; operating: string }): XarajatExpense => ({
    id: `e${++seq}`, occurredAt: '2026-10-01T05:00:00.000Z', reason: 'Sabab', categoryName: 'Operatsion',
    repayable: false, repayStatus: 'NOT_REPAYABLE', status: 'ACTIVE', paymentMethod: 'CASH',
    isAvans: false, counted: null, reversedExpenseId: null, kind: 'ACTIVE', folded: false, ...o,
  });
  const sum = (xs: Array<string | number>) => xs.reduce<number>((a, x) => a + Number(x), 0);

  // 100 000 written off, 40 000 paid two weeks later: the row's amount stays the loss now (60 000, what money.xarajat
  // counts), and its sub-line says what was written off (writtenOffAmount, read from the payload).
  it('a write-off partly paid later: the amount is the loss now, the sub-line names both the 100 000 written off and the loss now', () => {
    const s = xarajatSection({
      money: { ...day, xarajat: '90000' },
      avansTotal: '0',
      operatingExpenses: [exp({ amount: '30000', operating: '30000' })],
      writeOffs: [{ ...wo('NASIYA', 'd1', 'Karim aka', '60000'), writtenOffAmount: '100000' }],
    });
    expect(s.writeOffRows[0]).toMatchObject({ amount: '60000', title: 'Hisobdan chiqarilgan qarz · Karim aka' });
    expect(s.writeOffRows[0]!.sub.replace(/\u00a0/g, ' ')).toBe("hisobdan chiqarilgan: 100 000 so'm · zarar hozir: 60 000 so'm");
    expect(sum([...s.rows.map((r) => r.amount), ...s.writeOffRows.map((r) => r.amount)])).toBe(Number(s.total));
  });

  it('the walkthrough write-off day: one expense row 30 000 plus the nasiya loss 100 000 add up to Xarajat 130 000', () => {
    const s = xarajatSection({
      money: { ...day, xarajat: '130000' },
      avansTotal: '0',
      operatingExpenses: [exp({ amount: '30000', operating: '30000' })],
      writeOffs: [wo('NASIYA', 'd1', 'Karim aka', '100000')],
    });
    expect(s.writeOffRows).toEqual([
      { key: 'NASIYA-d1', label: 'Hisobdan chiqarilgan qarz', name: 'Karim aka', amount: '100000', title: 'Hisobdan chiqarilgan qarz', sub: 'Karim aka' },
    ]);
    expect(s.total).toBe('130000');
    expect(s.count).toBe(2);
    expect(sum([...s.rows.map((r) => r.amount), ...s.writeOffRows.map((r) => r.amount)])).toBe(Number(s.total));
  });

  it('an avans given and written off the same day: one loss row, the avans row stays in its block and adds nothing to Xarajat', () => {
    const avans = exp({ id: 'av', reason: 'Oshpazga avans', amount: '200000', operating: '0', repayable: true, repayStatus: 'WRITTEN_OFF', isAvans: true, counted: '200000' });
    const s = xarajatSection({
      money: { ...day, xarajat: '230000' },
      avansTotal: '200000', // the server's block total, read
      operatingExpenses: [exp({ amount: '30000', operating: '30000' }), avans],
      writeOffs: [wo('AVANS', 'av', 'Oshpazga avans', '200000')],
    });
    expect(s.rows.map((r) => r.id)).toHaveLength(1);
    expect(s.writeOffRows.map((r) => r.amount)).toEqual(['200000']);
    expect(sum([...s.rows.map((r) => r.amount), ...s.writeOffRows.map((r) => r.amount)])).toBe(230000);
    expect(s.avansRows).toEqual([expect.objectContaining({ id: 'av', amount: '200000', status: 'WRITTEN_OFF' })]);
    expect(s.avansTotal).toBe('200000');
    expect(s.count).toBe(2);
  });

  it('an avans cancelled the same day is one Bekor qilingan row in the avans block and counts 0 in its total', () => {
    const a = exp({ id: 'a', amount: '90000', operating: '0', repayable: true, repayStatus: 'PENDING', status: 'REVERSED', isAvans: true, counted: '0', kind: 'CANCELLED_SAME_DAY' });
    const ar = exp({ id: 'ar', amount: '90000', operating: '0', status: 'REVERSAL', isAvans: true, counted: '0', reversedExpenseId: 'a', kind: 'CANCELLED_SAME_DAY', folded: true });
    const s = xarajatSection({ money: { ...day, xarajat: '0' }, avansTotal: '0', operatingExpenses: [a, ar], writeOffs: [] });
    expect(s.rows).toEqual([]);
    // C6: the row shows what it counts, 0, like the same-day cancelled expense row; rows add up to the total.
    expect(s.avansRows.map((r) => [r.id, r.amount, r.status])).toEqual([['a', '0', 'CANCELLED']]);
    expect(s.avansTotal).toBe('0');
    expect(s.avansRows.reduce((sum, r) => sum + Number(r.amount), 0)).toBe(Number(s.avansTotal));
  });

  it('an avans undone on a later day still counts in full today (the money did leave), and its row says so', () => {
    const a = exp({ id: 'a', amount: '90000', operating: '0', repayable: true, repayStatus: 'PENDING', status: 'REVERSED', isAvans: true, counted: '90000', kind: 'UNDONE_LATER' });
    const s = xarajatSection({ money: { ...day, xarajat: '0' }, avansTotal: '90000', operatingExpenses: [a], writeOffs: [] });
    // m4: undone on a later day, so the row is not struck and says Keyin bekor qilingan; the row and the total agree.
    expect(s.avansRows.map((r) => [r.id, r.amount, r.status])).toEqual([['a', '90000', 'UNDONE_LATER']]);
    expect(s.avansTotal).toBe('90000');
  });

  // The renderer reads each avans row's `counted` and the block total; it holds no copy of the rule. Here the payload's
  // total (70 000) is deliberately NOT the sum of the rows' amounts the old rule would derive: the rows show what the
  // server sent. Rows: given 40 000 (counts 40 000), undone the next day 30 000 (counts 30 000), an old undo row (0).
  it("an old cross-day undo row of an avans counts 0 and says 'Oldingi kun yozuvi bekor qilingan', not struck", () => {
    const given = exp({ id: 'g', amount: '40000', operating: '0', repayable: true, repayStatus: 'PENDING', isAvans: true, counted: '40000' });
    const later = exp({ id: 'l', amount: '30000', operating: '0', repayable: true, repayStatus: 'PENDING', status: 'REVERSED', isAvans: true, counted: '30000', kind: 'UNDONE_LATER' });
    const old = exp({ id: 'o', amount: '25000', operating: '0', status: 'REVERSAL', isAvans: true, counted: '0', reversedExpenseId: 'gone', kind: 'EARLIER_DAY_UNDO' });
    const s = xarajatSection({ money: { ...day, xarajat: '0' }, avansTotal: '70000', operatingExpenses: [given, later, old], writeOffs: [] });
    expect(s.avansRows.map((r) => [r.id, r.amount, r.status])).toEqual([
      ['g', '40000', 'PENDING'], ['l', '30000', 'UNDONE_LATER'], ['o', '0', 'EARLIER_DAY_UNDO'],
    ]);
    expect(sum(s.avansRows.map((r) => r.amount))).toBe(Number(s.avansTotal));
  });

  // The renderer holds no copy of the rule: with no undo row in the list at all, the row's `kind` alone picks the word.
  it('maps the server kind to the status word without looking at the other rows', () => {
    const mk = (id: string, kind: XarajatExpense['kind'], o: Partial<XarajatExpense> = {}) =>
      exp({ id, amount: '10000', operating: '0', repayable: true, repayStatus: 'PARTIAL', isAvans: true, counted: '10000', kind, ...o });
    const s = xarajatSection({
      money: { ...day, xarajat: '0' }, avansTotal: '0', writeOffs: [],
      operatingExpenses: [mk('a', 'ACTIVE'), mk('b', 'CANCELLED_SAME_DAY'), mk('c', 'UNDONE_LATER'), mk('d', 'EARLIER_DAY_UNDO'), mk('e', 'CANCELLED_SAME_DAY', { folded: true })],
    });
    expect(s.avansRows.map((r) => [r.id, r.status])).toEqual([['a', 'PARTIAL'], ['b', 'CANCELLED'], ['c', 'UNDONE_LATER'], ['d', 'EARLIER_DAY_UNDO']]);
  });

  it('a same-day cancelled expense is one struck row contributing 0; the sum still equals Xarajat', () => {
    const e = exp({ id: 'x', reason: 'Taksi', amount: '20000', operating: '20000', status: 'REVERSED', kind: 'CANCELLED_SAME_DAY' });
    const er = exp({ id: 'xr', reason: 'REVERSAL: Taksi', amount: '20000', operating: '-20000', status: 'REVERSAL', reversedExpenseId: 'x', kind: 'CANCELLED_SAME_DAY', folded: true });
    const gaz = exp({ id: 'g', reason: 'Gaz', amount: '30000', operating: '30000' });
    const s = xarajatSection({ money: { ...day, xarajat: '30000' }, avansTotal: '0', operatingExpenses: [e, er, gaz], writeOffs: [] });
    expect(s.rows.map((r) => [r.id, r.amount, r.cancelled])).toEqual([['x', '0', true], ['g', '30000', false]]);
    expect(s.count).toBe(2);
    expect(sum(s.rows.map((r) => r.amount))).toBe(30000);
  });

  it("an undo of an earlier day's expense is shown at its own contribution (-amount), not hidden", () => {
    const er = exp({ id: 'xr', amount: '20000', operating: '-20000', status: 'REVERSAL', reversedExpenseId: 'old' });
    const s = xarajatSection({ money: { ...day, xarajat: '-20000' }, avansTotal: '0', operatingExpenses: [er], writeOffs: [] });
    expect(s.rows.map((r) => [r.id, r.amount, r.cancelled])).toEqual([['xr', '-20000', false]]);
  });

  it('a day with nothing has no rows and no avans block', () => {
    expect(xarajatSection({ money: day, avansTotal: '0', operatingExpenses: [], writeOffs: [] })).toEqual({
      rows: [], writeOffRows: [], total: '40000', count: 0, avansRows: [], avansTotal: '0',
    });
  });
});

describe('MEAL_TABLE_HEAD', () => {
  it("names the per-dish margin Ustama; Foyda stays the day's profit tile", () => {
    expect(MEAL_TABLE_HEAD).toEqual(['Ovqat / Kategoriya', 'Soni', 'Ovqat jami', 'Tan narx', 'Ustama']);
    expect(MEAL_TABLE_HEAD).not.toContain('Foyda');
  });
});

describe('drawerFigures with waiter payouts', () => {
  // 215 000 naqd Chiqim = Mahsulot xaridi 80 000 + Ofitsiantlarga berildi 45 000 + Boshqa 90 000.
  it('shows the payout as its own part of naqd Chiqim, read from the payload, and the three parts add up', () => {
    const paid: DayMoney = { ...day, chiqim: { naqd: '215000', karta: '0', jami: '215000' }, kassa: '-85000' };
    const f = drawerFigures(paid, { cashOutNaqdIngredient: '80000', cashOutNaqdOther: '90000' }, '45000');
    expect({ a: f.mahsulotXaridi, p: f.ofitsiantlarga, b: f.boshqa }).toEqual({ a: `-80${NB}000`, p: `-45${NB}000`, b: `-90${NB}000` });
    expect(80000 + 45000 + 90000).toBe(Number(paid.chiqim.naqd));
  });
  it('a day whose net payout is negative reads as money coming back, never a doubled minus', () => {
    // 150 000 naqd Chiqim = 80 000 + (-20 000 taken back) + 90 000.
    const back: DayMoney = { ...day, chiqim: { naqd: '150000', karta: '0', jami: '150000' }, kassa: '-20000' };
    const f = drawerFigures(back, { cashOutNaqdIngredient: '80000', cashOutNaqdOther: '90000' }, '-20000');
    expect(f.ofitsiantlarga).toBe(`+20${NB}000`);
    expect(f.ofitsiantlarga).not.toContain('--');
    expect(80000 - 20000 + 90000).toBe(Number(back.chiqim.naqd));
  });
});

describe('foodPurchasesBlock', () => {
  const item = (id: string, reason: string, amount: string, counted: string, status: 'ACTIVE' | 'REVERSED' | 'REVERSAL', paymentMethod: 'CASH' | 'CARD' = 'CASH', reversedExpenseId: string | null = null) =>
    ({ id, occurredAt: '2026-09-27T05:00:00.000Z', reason, amount, counted, status, paymentMethod, reversedExpenseId });
  const fp = {
    items: [
      item('a', 'Piyoz', '15000', '15000', 'ACTIVE'),
      item('b', 'Ziravor', '5000', '5000', 'ACTIVE', 'CARD'),
      item('c', 'Xato', '7000', '7000', 'REVERSED'),
      item('c2', 'REVERSAL: Xato', '7000', '-7000', 'REVERSAL', 'CASH', 'c'),
      item('d', 'Kecha: sabzi', '9000', '0', 'REVERSAL', 'CASH', 'gone'),
    ],
    total: '20000', naqd: '15000', karta: '5000',
  };

  it('is hidden on a day without purchases', () => {
    expect(foodPurchasesBlock({ items: [], total: '0', naqd: '0', karta: '0' })).toBeNull();
  });

  it('folds a same-day undo into one cancelled row at 0; rows add up to the total, naqd and karta are read, not added', () => {
    const b = foodPurchasesBlock(fp)!;
    expect(b.rows.map((r) => [r.id, r.amount, r.cancelled])).toEqual([['a', '15000', false], ['b', '5000', false], ['c', '0', true], ['d', '0', false]]);
    expect(b.rows.reduce((s, r) => s + Number(r.amount), 0)).toBe(Number(b.total));
    expect({ total: b.total, naqd: b.naqd, karta: b.karta, count: b.count }).toEqual({ total: '20000', naqd: '15000', karta: '5000', count: 4 });
  });

  it("an earlier day's undo counts 0, is not struck as a purchase of this day, and a day paid all in cash has no naqd/karta pair", () => {
    const b = foodPurchasesBlock(fp)!;
    expect(b.rows.map((r) => [r.id, r.cancelled, r.earlierDayUndo])).toEqual([['a', false, false], ['b', false, false], ['c', true, false], ['d', false, true]]);
    expect(b.showSplit).toBe(true);
    const cash = foodPurchasesBlock({ items: [item('a', 'Piyoz', '15000', '15000', 'ACTIVE')], total: '15000', naqd: '15000', karta: '0' })!;
    expect(cash.showSplit).toBe(false);
  });
});

describe('tannarxsizLine', () => {
  it('is shown only when some dish has no tan narx, and opens Ombor filtered', () => {
    expect(tannarxsizLine(0)).toBeNull();
    const l = tannarxsizLine(3)!;
    expect(l.label).toBe('Tan narxsiz taomlar: 3');
    expect(l.to).toBe('/ombor?filter=tannarx');
    expect(l.note).toBe("Bu taomlar sotilganda tan narx 0 deb olinadi, shuning uchun kunlik Foyda haqiqatdan katta ko'rinadi.");
  });
});

describe('outTone', () => {
  it('follows the sign signedOut prints: owed for a minus, settled for a plus, none at zero', () => {
    expect([outTone('30000'), outTone('-5000'), outTone('0')]).toEqual(['text-owed-ink', 'text-success-ink', undefined]);
    expect([signedOut('30000'), signedOut('-5000')].map((v) => v[0])).toEqual(['-', '+']);
  });
});
