/* eslint-disable @typescript-eslint/no-explicit-any */
// One ordinary trading day, then every surface that reports it (area 5, 6, 7).
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { at, boot, buildWorld, capturePrints, moneyWords, n, sale, setClock, type Env, type World } from './harness';

const printer = capturePrints();
let env: Env;
let w: World;
const D = '2026-09-29';
let ledger: any;

// Hand-computed truth for the day below.
const TRUTH = {
  gross: 171000, // A 100 000 + B 46 000 + C 25 000 (food only)
  discount: 6000,
  netSales: 165000,
  service: 25000,
  cash: 110000,
  card: 50000,
  nasiya: 30000,
  cogs: 73000, // Osh 2×25 000 + Choy 3×1 000 + Somsa 5×4 000 (Non, Achichuk have no tan narx)
  cashOut: 170000, // Keldi 80 000 + gas 40 000 + avans 50 000
  operating: 40000, // gas; Keldi is Tan narxi later, avans is owed back
  profit: 52000, // 165 000 − 73 000 − 40 000
  avansReturned: 20000,
  moneyIn: 180000, // cash 110 000 + card 50 000 + avans back 20 000
  drawer: 10000, // moneyIn − cashOut
  physicalCash: -40000, // cash 110 000 + avans back 20 000 − 170 000 paid from the till (card went to the bank)
  foodPortions: 13, // 2 + 2 + 5 + 2 + 1 + 1
};

const money = (s: string) => Number(String(s).replace(/[^\d-]/g, ''));
const pick = (msg: string, label: string) => {
  const m = msg.match(new RegExp(`${label}: <b>([^<]+)</b>`));
  return m ? money(m[1]!) : NaN;
};

beforeAll(async () => {
  setClock(at(`${D}T09:00`));
  env = await boot('day');
  w = await buildWorld(env.base);
  setClock(at(`${D}T10:00`));
  await sale(w, w.w1, [[w.items.osh, 2], [w.items.choy, 2], [w.items.xizmat, 2]], { payments: [{ method: 'CASH', amount: 110000 }] });
  setClock(at(`${D}T11:00`));
  await sale(w, w.w2, [[w.items.somsa, 5], [w.items.non, 2], [w.items.xizmat, 2]], { discountAmount: 6000, discountReason: 'Doimiy mijoz', payments: [{ method: 'CARD', amount: 50000 }] });
  setClock(at(`${D}T12:00`));
  await sale(w, w.w1, [[w.items.salat, 1], [w.items.choy, 1], [w.items.xizmat, 1]], { payments: [{ method: 'DEBT', amount: 30000 }], debt: { debtorName: 'Dilshod' } });
  setClock(at(`${D}T13:00`));
  await w.admin.post(`/api/stock/${w.items.somsa}/restock`, { qty: 20, paidUzs: 80000 });
  setClock(at(`${D}T14:00`));
  await w.admin.post('/api/expenses', { amount: 40000, reason: 'Gaz', occurredAt: at(`${D}T14:00`).toISOString() });
  setClock(at(`${D}T15:00`));
  const avans = await w.admin.post('/api/expenses', { amount: 50000, reason: 'Oshpazga avans', repayable: true, occurredAt: at(`${D}T15:00`).toISOString() });
  setClock(at(`${D}T16:00`));
  await w.admin.post(`/api/expenses/${avans.id}/returns`, { amount: 20000 });
  setClock(at(`${D}T16:30`));
  ledger = await env.svc.reports.dailyLedger(D);
});
afterAll(async () => {
  printer.restore();
  await env?.close();
});

describe('The day ledger (C29–C39)', () => {
  it('control: every canonical figure matches the hand-computed day', () => {
    const got = {
      gross: n(ledger.sales.gross), discount: n(ledger.sales.discount), netSales: n(ledger.sales.netSales),
      service: n(ledger.sales.serviceCharge), cash: n(ledger.cashflow.orderCash), card: n(ledger.cashflow.orderCard),
      nasiya: n(ledger.sales.debtSales), cogs: n(ledger.pnl.cogs), cashOut: n(ledger.cashflow.cashOut),
      operating: n(ledger.pnl.operatingExpense), profit: n(ledger.pnl.profit), avansReturned: n(ledger.cashflow.expenseReturns),
      moneyIn: n(ledger.cashflow.realCashIn), drawer: n(ledger.cashflow.drawerMovement),
    };
    const { physicalCash: _p, foodPortions: _f, ...expected } = TRUTH;
    expect(got).toEqual(expected);
  });

  it('control: the ledger over the trading day\'s window is the day ledger', async () => {
    const { start, end } = env.svc.time.tradingDayRange(D);
    const [byDay, byWindow] = await Promise.all([
      env.svc.reports.dailyLedger(D),
      env.svc.reports.ledgerForRange(start, end, D),
    ]);
    expect(byWindow).toEqual(byDay);
  });

  it('control: a window inside the day holds only what happened in it', async () => {
    // 10:30–11:30 holds the 11:00 card bill (50 000) and nothing else.
    const part = await env.svc.reports.ledgerForRange(at(`${D}T10:30`), at(`${D}T11:30`), D);
    expect({
      closed: part.sales.closedCount,
      card: n(part.cashflow.orderCard),
      cash: n(part.cashflow.orderCash),
      cashOut: n(part.cashflow.cashOut),
    }).toEqual({ closed: 1, card: 50000, cash: 0, cashOut: 0 });
  });

  it('control: a window reads naqd Kirim and the nasiya outstanding at its own end', async () => {
    // 11:30–16:30: no cash bill; avans back 20 000 at 16:00 is the only naqd Kirim. Dilshod's
    // 30 000 nasiya (12:00) is outstanding at 16:30, and was not yet at 11:30.
    const later = await env.svc.reports.ledgerForRange(at(`${D}T11:30`), at(`${D}T16:30`), D);
    const earlier = await env.svc.reports.ledgerForRange(at(`${D}T10:30`), at(`${D}T11:30`), D);
    expect({ naqd: n(later.money.kirim.naqd), outstanding: n(later.debt.outstandingAsOfEod), before: n(earlier.debt.outstandingAsOfEod) })
      .toEqual({ naqd: 20000, outstanding: 30000, before: 0 });
  });

  it('control: the day in the ledger\'s words — Sotuv, Xizmat haqi, Kirim, Chiqim, Xarajat, Kassa, Foyda (§3.9)', () => {
    expect(moneyWords(ledger.money)).toEqual({
      sotuv: 165000,
      xizmatHaqi: 25000,
      tanNarx: 73000,
      kirim: { naqd: 130000, karta: 50000, jami: 180000 }, // cash 110 000 + avans back 20 000; card 50 000
      chiqim: { naqd: 170000, karta: 0, jami: 170000 }, // Keldi 80 000 + gas 40 000 + avans 50 000, all from the till
      xarajat: 40000,
      kassa: -40000, // TRUTH.physicalCash
      foyda: 52000,
    });
  });

  it('control: Kunlik moliya, Hisobot kunlik, oylik and umumiy agree on Foyda and Kassa', async () => {
    const daily = await w.owner.get(`/api/reports/daily?date=${D}`);
    const admin = await w.admin.get(`/api/finance/daily?date=${D}`);
    const month = await w.owner.get(`/api/reports/monthly?month=${D.slice(0, 7)}`);
    const row = month.daily.find((r: any) => r.date === D);
    const period = await w.owner.get(`/api/reports/summary?from=${D}&to=${D}`);
    // Foyda 165 000 - 73 000 - 40 000 = 52 000; Kassa = naqd Kirim 130 000 (sales 110 000 + avans back 20 000)
    // - naqd Chiqim 170 000 (Keldi 80 000 + gas 40 000 + avans 50 000) = -40 000. Card 50 000 is not in the drawer.
    expect({
      ownerFoyda: n(daily.ledger.money.foyda), adminFoyda: n(admin.money.foyda), monthFoyda: n(row.money.foyda), periodFoyda: n(period.money.foyda),
      ownerKassa: n(daily.ledger.money.kassa), adminKassa: n(admin.drawer.movement), monthKassa: n(row.money.kassa), periodKassa: n(period.money.kassa),
    }).toEqual({
      ownerFoyda: TRUTH.profit, adminFoyda: TRUTH.profit, monthFoyda: TRUTH.profit, periodFoyda: TRUTH.profit,
      ownerKassa: TRUTH.physicalCash, adminKassa: TRUTH.physicalCash, monthKassa: TRUTH.physicalCash, periodKassa: TRUTH.physicalCash,
    });
  });
});

describe('Reports on the till (area 6)', () => {
  it('[issue 2] Kunlik moliya\'s "Bugungi naqd pul harakati" is the change in cash in the till (card goes to the bank)', async () => {
    const admin = await w.admin.get(`/api/finance/daily?date=${D}`);
    expect(
      n(admin.drawer.movement),
      `shown ${admin.drawer.movement}; the till's cash moved ${TRUTH.physicalCash} (Karta ${admin.cashflow.cardIn} is inside the shown figure)`,
    ).toBe(TRUTH.physicalCash);
  });

  it('[issue 10] Kunlik moliya\'s dish table totals food sales and food portions only', async () => {
    const admin = await w.admin.get(`/api/finance/daily?date=${D}`);
    expect({ sotuv: n(admin.mealSalesTotal.revenue), portions: admin.mealSalesTotal.qty })
      .toEqual({ sotuv: TRUTH.gross, portions: TRUTH.foodPortions });
  });

  it('[issue 11] every "Chiqim" is all the money paid out, and every "Xarajat" is what reduces profit (D17)', async () => {
    const admin = await w.admin.get(`/api/finance/daily?date=${D}`);
    const expenses = await w.admin.get(`/api/expenses?date=${D}`);
    const chiqim = {
      'Bugun → Chiqim': n(admin.money.chiqim.jami),
      'Chiqimlar → Chiqim': n(expenses.totals.cashOut),
      'Chiqimlar → rows': expenses.items.reduce((s: number, e: any) => s + n(e.signedAmount), 0),
      'Kunlik moliya → Chiqim': n(admin.outflow.totalOut),
    };
    const xarajat = { 'Kunlik moliya → Xarajat': n(admin.money.xarajat), 'Kunlik moliya → pnl': n(admin.pnl.operatingExpense) };
    expect({ chiqim, xarajat }).toEqual({
      chiqim: { 'Bugun → Chiqim': 170000, 'Chiqimlar → Chiqim': 170000, 'Chiqimlar → rows': 170000, 'Kunlik moliya → Chiqim': 170000 },
      xarajat: { 'Kunlik moliya → Xarajat': 40000, 'Kunlik moliya → pnl': 40000 },
    });
  });

  it('[issue 14] in the bill register, Naqd + Karta + Qarz adds up to the "Sof" column for every bill', async () => {
    const daily = await w.owner.get(`/api/reports/daily?date=${D}`);
    const off = daily.ordersTable
      .filter((r: any) => r.status === 'CLOSED')
      .filter((r: any) => n(r.cash) + n(r.card) + n(r.debt) !== n(r.net))
      .map((r: any) => `#${r.orderNumber}: Sof ${r.net}, paid ${n(r.cash) + n(r.card) + n(r.debt)} (Xizmat ${r.service}, no column on screen or PDF)`);
    expect(off).toEqual([]);
  });
});

describe("Owner's Telegram (area 7)", () => {
  const day = () => env.svc.time.tradingDayStart(D);

  it('[issue 13] /bugun: the Kirim lines add up to Kirim, and Kassa is the cash alone (D9)', async () => {
    const msg: string = env.svc.telegram.formatReportMessage(day(), await env.svc.reports.daily(day()));
    const block = msg.split('📥 <b>Kirim</b>')[1]!.split('\n  Kirim:')[0]!;
    const listed = [...block.matchAll(/<b>([^<]+)<\/b> so'm/g)].map((m) => money(m[1]!));
    expect({ listed: listed.reduce((s, v) => s + v, 0), kirim: pick(msg, 'Kirim'), kassa: pick(msg, 'Kassa') })
      .toEqual({ listed: 180000, kirim: 180000, kassa: -40000 });
  });

  it('[issue 9] /hafta "Sotuv" is the same Sotuv as /bugun', async () => {
    // The week's Jami reads its range ledger (K8); a one-day week's range ledger is that day's.
    const report = await env.svc.reports.daily(day());
    const msg: string = env.svc.telegram.formatWeekSummary([{ date: day(), report }], report.ledger);
    expect(pick(msg, 'Sotuv'), `/hafta Sotuv vs Sotuv ${TRUTH.netSales} (Xizmat haqi ${TRUTH.service})`).toBe(TRUTH.netSales);
  });

  it('[issue 12] /oylik shows the terms of Foyda so the owner can check it: Sotuv − Tan narx − Xarajat', async () => {
    const msg: string = env.svc.telegram.formatMonthlyMessage(await env.svc.reports.monthly(day()));
    expect({ sotuv: pick(msg, 'Sotuv'), tanNarx: pick(msg, 'Tan narx'), xarajat: pick(msg, 'Xarajat'), foyda: pick(msg, 'Foyda'), kassa: pick(msg, 'Kassa') })
      .toEqual({ sotuv: 165000, tanNarx: 73000, xarajat: 40000, foyda: 52000, kassa: -40000 });
  });

  it('[D17] /xarajatlar: Chiqim is the 170 000 paid out; Xarajat is the 40 000 that reduces profit', async () => {
    const msg: string = await env.svc.telegram.buildExpensesMessage(D);
    expect({ chiqim: pick(msg, 'Chiqim'), xarajat: pick(msg, 'Xarajat') }).toEqual({ chiqim: 170000, xarajat: 40000 });
  });

  it("[D17] /umumiy uses the ledger's words", async () => {
    const msg: string = env.svc.telegram.formatSummaryMessage(await env.svc.reports.summary({ from: day(), to: day() }));
    expect({
      sotuv: pick(msg, 'Sotuv'), tanNarx: pick(msg, 'Tan narx'), xarajat: pick(msg, 'Xarajat'), foyda: pick(msg, 'Foyda'),
      kirim: pick(msg, 'Kirim'), chiqim: pick(msg, 'Chiqim'), kassa: pick(msg, 'Kassa'),
    }).toEqual({ sotuv: 165000, tanNarx: 73000, xarajat: 40000, foyda: 52000, kirim: 180000, chiqim: 170000, kassa: -40000 });
  });
});
