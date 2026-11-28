/* eslint-disable @typescript-eslint/no-explicit-any */
// Kassa is the drawer's cash; Karta is its own line; nasiya is neither (money rules D9, D10, D17).
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { at, boot, buildWorld, capturePrints, moneyWords, n, sale, setClock, type Env, type World } from './harness';

const printer = capturePrints();
let env: Env;
let w: World;
const D = '2026-10-01';
let ledger: any;
const money = (s: string) => Number(String(s).replace(/[^\d-]/g, ''));
const pick = (msg: string, label: string) => {
  const m = msg.match(new RegExp(`${label}: <b>([^<]+)</b>`));
  return m ? money(m[1]!) : NaN;
};
let made: { cash: any; card: any; refused: { status: number; body: any } };

// Hand-computed truth for the day below, worked out line by line:
//   Sotuv 114 000 = Osh 2 x 45 000 + Somsa 3 x 8 000 (food only, no Xizmat haqi); Xizmat haqi 10 000; Tan narx 62 000.
//   Kirim: Naqd 60 000 (sale paid in cash); Karta 40 000 (sale paid by card) + 10 000 (nasiya repaid by card) = 50 000; jami 110 000.
//   Chiqim: Naqd 30 000 (Gaz); Karta 20 000 (Internet) + 5 000 (Xato yozildi) - 5 000 (undone the same day) = 20 000; jami 50 000.
//   Xarajat 30 000 + 20 000 = 50 000. Kassa = Naqd Kirim 60 000 - Naqd Chiqim 30 000 = 30 000 (card money is not in the drawer).
//   Foyda = 114 000 - 62 000 - 50 000 = 2 000. Nasiya 24 000 is in none of Kirim/Chiqim/Kassa today.
//   Drawer movement (ledger core, card included) = 110 000 - 50 000 = 60 000.
const TRUTH = {
  sotuv: 114000, // Osh 2 × 45 000 + Somsa 3 × 8 000
  xizmatHaqi: 10000, // Xizmat haqi 2 × 5 000
  tanNarx: 62000, // Osh 2 × 25 000 + Somsa 3 × 4 000
  kirim: { naqd: 60000, karta: 50000, jami: 110000 }, // Naqd 60 000; Karta 40 000 + nasiya to'lovi 10 000 by card
  chiqim: { naqd: 30000, karta: 20000, jami: 50000 }, // Gaz 30 000 Naqd; Internet 20 000 Karta; 5 000 Karta undone the same day
  xarajat: 50000,
  kassa: 30000, // 60 000 − 30 000
  foyda: 2000, // 114 000 − 62 000 − 50 000
  nasiya: 24000, // in none of the above
  drawerMovement: 60000, // ledger core, card included: 110 000 − 50 000
};

beforeAll(async () => {
  setClock(at(`${D}T09:00`));
  env = await boot('kassa');
  w = await buildWorld(env.base);
  setClock(at(`${D}T10:00`));
  await sale(w, w.w1, [[w.items.osh, 2], [w.items.xizmat, 2]], {
    payments: [{ method: 'CASH', amount: 60000 }, { method: 'CARD', amount: 40000 }],
  });
  setClock(at(`${D}T11:00`));
  const b = await sale(w, w.w2, [[w.items.somsa, 3]], { payments: [{ method: 'DEBT', amount: 24000 }], debt: { debtorName: 'Olim' } });
  setClock(at(`${D}T12:00`));
  const debt = await env.prisma.debt.findFirstOrThrow({ where: { orderId: b.id } });
  await w.admin.post(`/api/debts/${debt.id}/repayments`, { amount: 10000, method: 'CARD' });
  setClock(at(`${D}T13:00`));
  const when = at(`${D}T13:00`).toISOString();
  const cash = await w.admin.post('/api/expenses', { amount: 30000, reason: 'Gaz', occurredAt: when });
  const card = await w.admin.post('/api/expenses', { amount: 20000, reason: 'Internet', paymentMethod: 'CARD', occurredAt: when });
  const wrong = await w.admin.post('/api/expenses', { amount: 5000, reason: 'Xato yozildi', paymentMethod: 'CARD', occurredAt: when });
  await w.admin.post(`/api/expenses/${wrong.id}/reverse`, { note: 'Xato yozildi' });
  const refused = await w.admin.call('POST', '/api/expenses', { amount: 1000, reason: 'Nasiya chiqim', paymentMethod: 'DEBT', occurredAt: when });
  made = { cash, card, refused };
  setClock(at(`${D}T16:00`));
  ledger = await env.svc.reports.dailyLedger(D);
});
afterAll(async () => {
  printer.restore();
  await env?.close();
});

describe('An expense is Naqd or Karta (D10)', () => {
  it('[D10] an expense is Naqd unless Karta is chosen, and never Nasiya', () => {
    expect({
      cash: made.cash.paymentMethod,
      card: made.card.paymentMethod,
      refused: made.refused.status,
      code: made.refused.body?.error?.code,
    }).toEqual({ cash: 'CASH', card: 'CARD', refused: 400, code: 'VALIDATION' });
  });

  it('[D10] Chiqimlar splits the day\'s Chiqim into Naqd and Karta; an undo gives back its own method', async () => {
    const day = await w.admin.get(`/api/expenses?date=${D}`);
    expect({ cashOut: n(day.totals.cashOut), naqd: n(day.totals.cashOutNaqd), karta: n(day.totals.cashOutKarta) })
      .toEqual({ cashOut: TRUTH.chiqim.jami, naqd: TRUTH.chiqim.naqd, karta: TRUTH.chiqim.karta });
  });
});

describe('Hisobot kunlik (D10)', () => {
  it("[D10] each Chiqimlar row carries its To'lov (Naqd or Karta); the undo row carries its original's", async () => {
    const r = await w.owner.get(`/api/reports/daily?date=${D}`);
    expect(r.expenses.items.map((e: any) => [e.reason, e.status, e.paymentMethod]).sort()).toEqual([
      ['Gaz', 'ACTIVE', 'CASH'], ['Internet', 'ACTIVE', 'CARD'], ['REVERSAL: Xato yozildi', 'REVERSAL', 'CARD'], ['Xato yozildi', 'REVERSED', 'CARD'],
    ].sort());
  });
});

describe('Telegram (D9, §4 33)', () => {
  it('[D9] /bugun: Kirim 110 000 with its Karta lines, Kassa 30 000, and the nasiya sale outside Kirim', async () => {
    const msg: string = env.svc.telegram.formatReportMessage(env.svc.time.tradingDayStart(D), await env.svc.reports.daily(env.svc.time.tradingDayStart(D)));
    const kirimBlock = msg.split('📥 <b>Kirim</b>')[1]!.split('\n  Kirim:')[0]!;
    expect({
      kirim: pick(msg, 'Kirim'),
      kassa: pick(msg, 'Kassa'),
      kartaSotuv: pick(msg, "Karta to'lov"),
      kartaNasiya: pick(msg, "Nasiya to'lovi \\(karta\\)"),
      nasiyaInKirim: kirimBlock.includes('Nasiyaga sotildi'),
      nasiyaSold: pick(msg, 'Nasiyaga sotildi'),
    }).toEqual({ kirim: 110000, kassa: 30000, kartaSotuv: 40000, kartaNasiya: 10000, nasiyaInKirim: false, nasiyaSold: 24000 });
  });

  it('[issue 33] /bugun groups money with spaces and never with commas', async () => {
    const anchor = at(`${D}T12:00`);
    const report = await env.svc.reports.daily(anchor);
    const msg: string = env.svc.telegram.formatReportMessage(anchor, report);
    expect({ commas: /\d,\d{3}/.test(msg), nbsp: /\d\u00a0\d{3}/.test(msg), spaced: /\b\d{1,3}( \d{3})+\b/.test(msg) }, msg).toEqual({ commas: false, nbsp: false, spaced: true });
  });
});

describe('The day ledger (D9, D10, D17)', () => {
  it('[D9] Kassa is the cash alone, Karta is its own line, and nasiya is in neither', () => {
    expect({
      money: moneyWords(ledger.money),
      nasiya: n(ledger.sales.debtSales),
      drawerMovement: n(ledger.cashflow.drawerMovement),
    }).toEqual({
      money: {
        sotuv: TRUTH.sotuv, xizmatHaqi: TRUTH.xizmatHaqi, tanNarx: TRUTH.tanNarx,
        kirim: TRUTH.kirim, chiqim: TRUTH.chiqim, xarajat: TRUTH.xarajat, kassa: TRUTH.kassa, foyda: TRUTH.foyda,
      },
      nasiya: TRUTH.nasiya,
      drawerMovement: TRUTH.drawerMovement,
    });
  });
});

describe('The month and the range (D17)', () => {
  it('[D17] Hisobot oylik (the day row and the month) and umumiy carry the same money as the day', async () => {
    const month = await w.owner.get(`/api/reports/monthly?month=${D.slice(0, 7)}`);
    const row = month.daily.find((r: any) => r.date === D);
    const period = await w.owner.get(`/api/reports/summary?from=${D}&to=${D}`);
    const day = moneyWords(ledger.money);
    expect({ row: moneyWords(row.money), month: moneyWords(month.totals.money), period: moneyWords(period.money) })
      .toEqual({ row: day, month: day, period: day });
    // The category table's Jami Ustama is the server's own: food 114 000 (before Chegirma) - Tan narx 62 000 = 52 000.
    expect(n(period.incomes.totals.profit)).toBe(52000);
  });
});

describe('Kunlik moliya (D9, D18)', () => {
  it('[D9] Kunlik moliya\'s Kassa is 30 000, the cash alone; Karta 50 000 is shown beside it, not inside it', async () => {
    const admin = await w.admin.get(`/api/finance/daily?date=${D}`);
    expect({
      kassa: n(admin.drawer.movement),
      money: moneyWords(admin.money),
      kirim: n(admin.cashflow.totalIn),
      chiqim: n(admin.outflow.totalOut),
      xizmat: admin.serviceLine,
    }).toEqual({
      kassa: TRUTH.kassa,
      money: moneyWords(ledger.money),
      kirim: TRUTH.kirim.jami,
      chiqim: TRUTH.chiqim.jami,
      xizmat: { qty: 2, amount: '10000' },
    });
  });
});

describe('A reversal on the next day (D17: one word, one number)', () => {
  // Own month in the same database: D1 = 2026-11-05, D2 = 2026-11-06, no sales.
  //   D1: Gaz 20 000 Naqd (E) and Internet 12 000 Karta.        Chiqim Naqd 20 000, Karta 12 000, jami 32 000; Kassa -20 000.
  //   D2: E is reversed (the row is stamped D2, its original is D1): the cash left on D1, so on D2 it counts 0
  //       (same-trading-day rule): Chiqim 0, Kassa 0.
  //   Range D1..D2 = D1 + D2: Chiqim Naqd 20 000, Karta 12 000, Kassa -20 000. The old range-widened rule
  //   (original inside the range, so it subtracts) gave Naqd 0 and Kassa 0, which no day showed.
  const D1 = '2026-11-05';
  const D2 = '2026-11-06';
  beforeAll(async () => {
    // Rows go in through Prisma: the harness sessions are valid on the October clock only.
    const row = { categoryId: 'seed-cat-operational', createdById: 'seed-admin' };
    const e = await env.prisma.expense.create({ data: { ...row, amount: 20000, reason: 'Gaz', occurredAt: at(`${D1}T10:00`), status: 'REVERSED' } });
    await env.prisma.expense.create({ data: { ...row, amount: 12000, reason: 'Internet', occurredAt: at(`${D1}T11:00`), paymentMethod: 'CARD' } });
    await env.prisma.expense.create({
      data: {
        categoryId: 'seed-cat-operational', amount: 20000, reason: 'REVERSAL: Gaz', occurredAt: at(`${D2}T10:00`),
        status: 'REVERSAL', reversedExpenseId: e.id, createdById: 'seed-admin',
      },
    });
    setClock(at(`${D}T16:00`));
  });
  it('[D17] the range carries the sum of its days, and the month the same', async () => {
    const d1 = moneyWords((await env.svc.reports.dailyLedger(D1)).money);
    const d2 = moneyWords((await env.svc.reports.dailyLedger(D2)).money);
    const range = moneyWords((await env.svc.reports.summary({ from: env.svc.time.tradingDayStart(D1), to: env.svc.time.tradingDayStart(D2) })).money);
    const month = moneyWords((await w.owner.get(`/api/reports/monthly?month=${D1.slice(0, 7)}`)).totals.money);
    const sum = {
      sotuv: d1.sotuv + d2.sotuv, xizmatHaqi: d1.xizmatHaqi + d2.xizmatHaqi, tanNarx: d1.tanNarx + d2.tanNarx,
      kirim: { naqd: d1.kirim.naqd + d2.kirim.naqd, karta: d1.kirim.karta + d2.kirim.karta, jami: d1.kirim.jami + d2.kirim.jami },
      chiqim: { naqd: d1.chiqim.naqd + d2.chiqim.naqd, karta: d1.chiqim.karta + d2.chiqim.karta, jami: d1.chiqim.jami + d2.chiqim.jami },
      xarajat: d1.xarajat + d2.xarajat, kassa: d1.kassa + d2.kassa, foyda: d1.foyda + d2.foyda,
    };
    expect({ d1: d1.chiqim, d2: d2.chiqim, kassa: [d1.kassa, d2.kassa] }).toEqual({
      d1: { naqd: 20000, karta: 12000, jami: 32000 },
      d2: { naqd: 0, karta: 0, jami: 0 },
      kassa: [-20000, 0],
    });
    expect({ range, month }).toEqual({ range: sum, month: sum });
  });

  it('[D17] the range\'s Chiqim bullets add up to the Chiqim line above them', async () => {
    const summary = await env.svc.reports.summary({ from: env.svc.time.tradingDayStart(D1), to: env.svc.time.tradingDayStart(D2) });
    const bullets: Array<{ categoryName: string; amount: string }> = summary.chiqimByCategory;
    expect({
      sum: bullets.reduce((s, b) => s + n(b.amount), 0),
      jami: n(summary.money.chiqim.jami),
      bullets: bullets.map((b) => [b.categoryName, n(b.amount)]),
    }).toEqual({ sum: 32000, jami: 32000, bullets: [['Operatsion', 32000]] });
    // Telegram /umumiy prints those bullets under the Chiqim line.
    const msg: string = env.svc.telegram.formatSummaryMessage(summary);
    expect(msg.split('Chiqim:')[1]!.split('Kassa')[0]).toMatch(/Operatsion: 32 000 so'm/);
    // cash.* is untouched: the range-widened rule still nets the cross-day undo (20 000 - 20 000 + 12 000).
    expect(summary.cash.expensesByCategory.map((b: any) => n(b.amount))).toEqual([12000]);
    expect(n(summary.cash.totalOut)).toBe(12000);
  });
});

describe('A reversal across the range\'s edge (D17: the range is the sum of its days)', () => {
  // Own days: A = 2026-11-10 (Gaz 15 000 Naqd, undone on B), B = 2026-11-11 (the REVERSAL row),
  //           C = 2026-11-12 (Servis 9 000 Karta, undone on 2026-11-13, outside the range C..C).
  //   A: Chiqim Naqd 15 000.  B: 0 (the cash left on A).  C: Karta 9 000 (the undo is on the next day).
  //   Range B..B: the original is before `from`, the reversal is inside -> 0, the same as day B.
  //   Range C..C: the original is inside, the reversal is after `to` -> Karta 9 000, the same as day C.
  const A = '2026-11-10';
  const B = '2026-11-11';
  const C = '2026-11-12';
  const E = '2026-11-13';
  beforeAll(async () => {
    const row = { categoryId: 'seed-cat-operational', createdById: 'seed-admin' };
    const gaz = await env.prisma.expense.create({ data: { ...row, amount: 15000, reason: 'Gaz', occurredAt: at(`${A}T10:00`), status: 'REVERSED' } });
    await env.prisma.expense.create({ data: { ...row, amount: 15000, reason: 'REVERSAL: Gaz', occurredAt: at(`${B}T10:00`), status: 'REVERSAL', reversedExpenseId: gaz.id } });
    const servis = await env.prisma.expense.create({ data: { ...row, amount: 9000, reason: 'Servis', occurredAt: at(`${C}T10:00`), paymentMethod: 'CARD', status: 'REVERSED' } });
    await env.prisma.expense.create({ data: { ...row, amount: 9000, reason: 'REVERSAL: Servis', occurredAt: at(`${E}T10:00`), status: 'REVERSAL', reversedExpenseId: servis.id, paymentMethod: 'CARD' } });
  });
  const range = async (from: string, to: string) =>
    env.svc.reports.summary({ from: env.svc.time.tradingDayStart(from), to: env.svc.time.tradingDayStart(to) });

  it('[D17] original before `from`, reversal inside: the range equals the day', async () => {
    const r = await range(B, B);
    const day = (await env.svc.reports.dailyLedger(B)).money;
    expect({ range: moneyWords(r.money), chiqimByCategory: r.chiqimByCategory }).toEqual({ range: moneyWords(day), chiqimByCategory: [] });
    expect(moneyWords(r.money).chiqim).toEqual({ naqd: 0, karta: 0, jami: 0 });
  });

  it('[D17] original inside, reversal after `to`: the range equals the day', async () => {
    const r = await range(C, C);
    const day = (await env.svc.reports.dailyLedger(C)).money;
    expect(moneyWords(r.money)).toEqual(moneyWords(day));
    expect(moneyWords(r.money).chiqim).toEqual({ naqd: 0, karta: 9000, jami: 9000 });
    expect(r.chiqimByCategory.map((b: any) => [b.categoryName, n(b.amount)])).toEqual([['Operatsion', 9000]]);
  });

  it('[D17] the range A..E (both undos inside) is the sum of its four days', async () => {
    const r = moneyWords((await range(A, E)).money);
    let naqd = 0, karta = 0;
    for (const d of [A, B, C, E]) {
      const m = moneyWords((await env.svc.reports.dailyLedger(d)).money);
      naqd += m.chiqim.naqd; karta += m.chiqim.karta;
    }
    expect({ naqd: r.chiqim.naqd, karta: r.chiqim.karta }).toEqual({ naqd: 15000, karta: 9000 });
    expect({ naqd, karta }).toEqual({ naqd: r.chiqim.naqd, karta: r.chiqim.karta });
  });
});

describe('An avans and a cross-day undo in one range (the Chiqim lines add up)', () => {
  // Own days: P = 2026-11-16 (Gaz 15 000 Naqd, undone on Q), Q = 2026-11-17.
  //   Q holds the REVERSAL of Gaz (the cash left on P, so it offsets nothing on Q), an avans of
  //   50 000 Naqd (repayable, a cash outflow), and Servis 7 000 Karta undone the same day.
  //   Day Q: Kiritilgan 50 000 + 7 000 = 57 000; Bekor (shu kun) 7 000; Chiqim 57 000 - 7 000 = 50 000
  //          = Naqd 50 000 + Karta 7 000 - 7 000 = 0.
  //   Range P..Q: Naqd 15 000 + 50 000 = 65 000; Karta 0; Chiqim 65 000.
  const P = '2026-11-16';
  const Q = '2026-11-17';
  beforeAll(async () => {
    const row = { categoryId: 'seed-cat-operational', createdById: 'seed-admin' };
    const gaz = await env.prisma.expense.create({ data: { ...row, amount: 15000, reason: 'Gaz', occurredAt: at(`${P}T10:00`), status: 'REVERSED' } });
    await env.prisma.expense.create({ data: { ...row, amount: 15000, reason: 'REVERSAL: Gaz', occurredAt: at(`${Q}T09:00`), status: 'REVERSAL', reversedExpenseId: gaz.id } });
    await env.prisma.expense.create({ data: { ...row, amount: 50000, reason: 'Oshpazga avans', repayable: true, occurredAt: at(`${Q}T10:00`) } });
    const servis = await env.prisma.expense.create({ data: { ...row, amount: 7000, reason: 'Servis', occurredAt: at(`${Q}T11:00`), paymentMethod: 'CARD', status: 'REVERSED' } });
    await env.prisma.expense.create({ data: { ...row, amount: 7000, reason: 'REVERSAL: Servis', occurredAt: at(`${Q}T12:00`), status: 'REVERSAL', reversedExpenseId: servis.id, paymentMethod: 'CARD' } });
  });

  it("the range's Chiqim categories sum to its Chiqim, avans and cross-day undo included", async () => {
    const r = await env.svc.reports.summary({ from: env.svc.time.tradingDayStart(P), to: env.svc.time.tradingDayStart(Q) });
    const list: Array<{ categoryName: string; amount: string }> = r.chiqimByCategory;
    expect({ sum: list.reduce((s, b) => s + n(b.amount), 0), money: moneyWords(r.money).chiqim, list: list.map((b) => [b.categoryName, n(b.amount)]) })
      .toEqual({ sum: 65000, money: { naqd: 65000, karta: 0, jami: 65000 }, list: [['Operatsion', 65000]] });
  });

  it("the day's Kiritilgan - Bekor (shu kun) = Chiqim = Naqd + Karta on the avans day", async () => {
    const day = await env.svc.reports.dailyLedger(Q);
    expect({
      kiritilgan: n(day.outflow.expenseGross),
      bekor: n(day.outflow.expenseSameDayReversal),
      chiqim: moneyWords(day.money).chiqim,
    }).toEqual({ kiritilgan: 57000, bekor: 7000, chiqim: { naqd: 50000, karta: 0, jami: 50000 } });
  });
});
