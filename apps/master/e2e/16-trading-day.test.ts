/* eslint-disable @typescript-eslint/no-explicit-any */
// The trading day ends at 05:00 Tashkent (money rules D11): a bill closed at
// 02:30 belongs to the evening before in every report, while the bill itself
// keeps its real date and time.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { at, boot, buildWorld, capturePrints, n, openOrder, sale, sendOrder, setClock, type Env, type World } from './harness';

const printer = capturePrints();
let env: Env;
let w: World;
const EVE = '2026-09-29';
const NEXT = '2026-09-30';
const OCT1 = '2026-10-01';
const ids: Record<'A' | 'B' | 'C' | 'D' | 'E' | 'F', string> = { A: '', B: '', C: '', D: '', E: '', F: '' };
const cash = (amount: number) => ({ payments: [{ method: 'CASH', amount }] });

async function clock(local: string) {
  setClock(at(local));
  await w.relogin(); // admin sessions last 8 hours
}

// Hand-computed truth, by trading day.
//   A 29.09 22:00 Aziz   Osh 2 + Xizmat 2   Naqd  100 000  (food 90 000, xizmat 10 000, tan narx 50 000)
//   E 30.09 00:40 Aziz   Choy 1, sent, cancelled by the admin at 01:00
//   B 30.09 02:30 Aziz   Somsa 2 + Xizmat 1 Karta  21 000  (food 16 000, xizmat  5 000, tan narx  8 000)
//     30.09 03:00        Gaz expense                15 000
//   C 30.09 04:59 Bekzod Choy 2             Naqd   10 000  (food 10 000,                 tan narx  2 000)
//   D 30.09 05:00 Bekzod Osh 1              Naqd   45 000  (food 45 000,                 tan narx 25 000)
//   F 01.10 02:00 Aziz   Somsa 1            Naqd    8 000  (food  8 000,                 tan narx  4 000)
const EVE_TRUTH = {
  closed: 3, canceled: 1, netSales: 116000, service: 15000, cash: 110000, card: 21000,
  cogs: 60000, operating: 15000, profit: 41000, cashOut: 15000, moneyIn: 131000, drawer: 116000,
};
const NEXT_TRUTH = {
  closed: 2, canceled: 0, netSales: 53000, service: 0, cash: 53000, card: 0,
  cogs: 29000, operating: 0, profit: 24000, cashOut: 0, moneyIn: 53000, drawer: 53000,
};
const figures = (l: any) => ({
  closed: l.sales.closedCount, canceled: l.sales.canceledCount, netSales: n(l.sales.netSales),
  service: n(l.sales.serviceCharge), cash: n(l.cashflow.orderCash), card: n(l.cashflow.orderCard),
  cogs: n(l.pnl.cogs), operating: n(l.pnl.operatingExpense), profit: n(l.pnl.profit),
  cashOut: n(l.cashflow.cashOut), moneyIn: n(l.cashflow.realCashIn), drawer: n(l.cashflow.drawerMovement),
});

beforeAll(async () => {
  process.env.TZ = 'UTC';
  setClock(at(`${EVE}T09:00`));
  env = await boot('trading-day');
  w = await buildWorld(env.base);
  await clock(`${EVE}T22:00`);
  ids.A = (await sale(w, w.w1, [[w.items.osh, 2], [w.items.xizmat, 2]], cash(100000))).id;
  await clock(`${NEXT}T00:40`);
  ids.E = await openOrder(w.w1, w.nextTable(), [[w.items.choy, 1]]);
  await sendOrder(w.w1, ids.E);
  await clock(`${NEXT}T01:00`);
  await w.admin.post(`/api/orders/${ids.E}/cancel`, { reason: 'Mehmon ketdi' });
  await clock(`${NEXT}T02:30`);
  ids.B = (await sale(w, w.w1, [[w.items.somsa, 2], [w.items.xizmat, 1]], { payments: [{ method: 'CARD', amount: 21000 }] })).id;
  await clock(`${NEXT}T03:00`);
  await w.admin.post('/api/expenses', { amount: 15000, reason: 'Gaz', occurredAt: at(`${NEXT}T03:00`).toISOString() });
  await clock(`${NEXT}T04:59`);
  ids.C = (await sale(w, w.w2, [[w.items.choy, 2]], cash(10000))).id;
  await clock(`${NEXT}T05:00`);
  ids.D = (await sale(w, w.w2, [[w.items.osh, 1]], cash(45000))).id;
  await clock(`${OCT1}T02:00`);
  ids.F = (await sale(w, w.w1, [[w.items.somsa, 1]], cash(8000))).id;
});
afterAll(async () => {
  printer.restore();
  await env?.close();
});

describe('The trading day ends at 05:00 (D11)', () => {
  it('[D11] bills closed between 00:00 and 05:00 belong to the evening before', async () => {
    expect({
      [EVE]: figures(await env.svc.reports.dailyLedger(EVE)),
      [NEXT]: figures(await env.svc.reports.dailyLedger(NEXT)),
    }).toEqual({ [EVE]: EVE_TRUTH, [NEXT]: NEXT_TRUTH });
  });

  it('[D11] 04:59 is the evening before, 05:00 is the new day', async () => {
    const billsOf = async (day: string) =>
      (await env.svc.reports.dailyLedger(day)).lines.closedOrders.map((o: any) => o.orderId).sort();
    expect({ [EVE]: await billsOf(EVE), [NEXT]: await billsOf(NEXT) }).toEqual({
      [EVE]: [ids.A, ids.B, ids.C].sort(),
      [NEXT]: [ids.D, ids.F].sort(),
    });
  });

  it('[D11] owner daily, admin daily, the month and the period report agree on the trading day', async () => {
    const daily = await w.owner.get(`/api/reports/daily?date=${EVE}`);
    const admin = await w.admin.get(`/api/finance/daily?date=${EVE}`);
    const month = await w.owner.get(`/api/reports/monthly?month=${EVE.slice(0, 7)}`);
    const row = month.daily.find((r: any) => r.date === EVE);
    const period = await w.owner.get(`/api/reports/summary?from=${EVE}&to=${EVE}`);
    const periodNext = await w.owner.get(`/api/reports/summary?from=${NEXT}&to=${NEXT}`);
    const nextDaily = await w.owner.get(`/api/reports/daily?date=${NEXT}`);
    const nextAdmin = await w.admin.get(`/api/finance/daily?date=${NEXT}`);
    const nextRow = (await w.owner.get(`/api/reports/monthly?month=${NEXT.slice(0, 7)}`)).daily.find((r: any) => r.date === NEXT);
    // Kassa is the cash alone (D9): evening Naqd sales 110 000 - Gaz 15 000 = 95 000 (the Karta 21 000 is not in the drawer);
    // next day Naqd 53 000 - 0 = 53 000. Foyda is the profit figure: 41 000 and 24 000.
    expect({
      foyda: [daily.ledger.money.foyda, admin.money.foyda, row.money.foyda, period.money.foyda].map(n),
      kassa: [daily.ledger.money.kassa, admin.drawer.movement, row.money.kassa, period.money.kassa].map(n),
      nextFoyda: [nextDaily.ledger.money.foyda, nextAdmin.money.foyda, nextRow.money.foyda, periodNext.money.foyda].map(n),
      nextKassa: [nextDaily.ledger.money.kassa, nextAdmin.drawer.movement, nextRow.money.kassa, periodNext.money.kassa].map(n),
    }).toEqual({
      foyda: [41000, 41000, 41000, 41000],
      kassa: [95000, 95000, 95000, 95000],
      nextFoyda: [24000, 24000, 24000, 24000],
      nextKassa: [53000, 53000, 53000, 53000],
    });
    // The older profit and card-inclusive figures the surfaces still return, each on its own meaning.
    expect({
      ownerProfit: n(daily.results.salesBasedProfit), adminProfit: n(admin.pnl.profit),
      monthProfit: n(row.pnl.profit), periodProfit: n(period.pnl.profit), nextPeriodProfit: n(periodNext.pnl.profit),
      // Card-inclusive drawer movement (ledger core: all money in 131 000 - Gaz 15 000 = 116 000), not Kassa.
      ownerMovement: n(daily.results.cashflowBasedNet), monthMovement: n(row.results.cashflowBasedNet), periodFarq: n(period.cash.farq),
    }).toEqual({
      ownerProfit: 41000, adminProfit: 41000, monthProfit: 41000, periodProfit: 41000, nextPeriodProfit: 24000,
      ownerMovement: 116000, monthMovement: 116000, periodFarq: 116000,
    });
  });

  it("[D11] an expense paid at 03:00 is the evening before's", async () => {
    const eve = await w.admin.get(`/api/expenses?date=${EVE}`);
    const next = await w.admin.get(`/api/expenses?date=${NEXT}`);
    expect({
      eveDate: eve.date,
      eve: eve.items.map((e: any) => [e.reason, n(e.amount)]),
      next: next.items.length,
    }).toEqual({ eveDate: EVE, eve: [['Gaz', 15000]], next: 0 });
  });

  it('[D11] a bill at 02:00 on 1 October is September\'s', async () => {
    const sep = await w.owner.get('/api/reports/monthly?month=2026-09');
    const oct = await w.owner.get('/api/reports/monthly?month=2026-10');
    expect({
      sepNetSales: n(sep.totals.netSales),
      sep30: n(sep.daily.find((r: any) => r.date === NEXT).sales.netSales),
      octBills: oct.totals.closedOrders,
    }).toEqual({ sepNetSales: 169000, sep30: 53000, octBills: 0 });
  });

  it('[D11] Buyurtmalar lists the trading day\'s closed and cancelled bills', async () => {
    const closed = await w.admin.get(`/api/orders?status=CLOSED&date=${EVE}`);
    const canceled = await w.admin.get(`/api/orders?status=CANCELED&date=${EVE}`);
    expect({
      closed: closed.map((o: any) => o.id).sort(),
      canceled: canceled.map((o: any) => o.id),
    }).toEqual({ closed: [ids.A, ids.B, ids.C].sort(), canceled: [ids.E] });
  });

  it('[D11] Xodimlar maoshi puts Xizmat haqi on its trading day', async () => {
    const m = await w.admin.get(`/api/finance/service-charge?from=${EVE}&to=${NEXT}`);
    const aziz = m.waiters.find((r: any) => r.waiterName === 'Aziz');
    expect({ days: m.dayLabels.map((d: any) => d.key), aziz: aziz.daily.map(n), total: n(aziz.total) })
      .toEqual({ days: [EVE, NEXT], aziz: [15000, 0], total: 15000 });
  });

  it('[D11] the bill printed at 02:30 keeps its real date and time', () => {
    expect(printer.billFor(ids.B).info).toContain('Sana: 30.09.2026 02:30');
  });

  it('[D11] the Telegram day report names the trading day and counts its bills', async () => {
    const anchor = env.svc.time.tradingDayStart(EVE);
    const msg: string = env.svc.telegram.formatReportMessage(anchor, await env.svc.reports.daily(anchor));
    expect({
      title: msg.includes('29.09.2026 — kunlik hisobot'),
      bills: msg.match(/Yopilgan buyurtmalar: <b>(\d+)<\/b>/)?.[1],
    }).toEqual({ title: true, bills: '3' });
  });
});

describe('"Today" at 02:45 is the evening before (D11)', () => {
  beforeAll(async () => {
    await clock(`${NEXT}T02:45`);
  });

  it("[D11] a waiter's today, asked at 02:45, is the evening's", async () => {
    const s = await w.w1.get('/api/me/today-stats');
    expect({
      date: s.date, ordersClosed: s.ordersClosed, ordersCanceled: s.ordersCanceled,
      foodRevenue: n(s.foodRevenue), serviceEarned: n(s.serviceEarned), totalBilled: n(s.totalBilled),
    }).toEqual({ date: EVE, ordersClosed: 2, ordersCanceled: 1, foodRevenue: 106000, serviceEarned: 15000, totalBilled: 121000 });
  });

  it("[D11] the admin's waiter list, asked at 02:45, is the evening's", async () => {
    const s = await w.admin.get('/api/users/today-stats');
    expect({ date: s.date, orders: Object.fromEntries(s.items.map((r: any) => [r.waiterName, r.orders])) })
      .toEqual({ date: EVE, orders: { Aziz: 2, Bekzod: 1 } });
  });

  it("[D11] the waiter's calendar puts each bill on its trading day", async () => {
    const r = await w.w1.get(`/api/me/range-stats?from=${EVE}&to=${NEXT}`);
    expect(r.days.map((d: any) => [d.date, d.ordersClosed, n(d.serviceEarned)]))
      .toEqual([[EVE, 2, 15000], [NEXT, 1, 0]]);
  });

  it('[D11] an expense booked at 23:00 can still be undone at 02:00', async () => {
    await clock(`${EVE}T23:00`);
    const svet = await w.admin.post('/api/expenses', { amount: 5000, reason: 'Svet', occurredAt: at(`${EVE}T23:00`).toISOString() });
    await clock(`${NEXT}T02:00`);
    const undo = await w.admin.call('POST', `/api/expenses/${svet.id}/reverse`, { note: "Noto'g'ri kiritildi" });
    const after = figures(await env.svc.reports.dailyLedger(EVE));
    expect({ undo: undo.status < 300, cashOut: after.cashOut, operating: after.operating })
      .toEqual({ undo: true, cashOut: 15000, operating: 15000 });
  });
});

describe("The owner's monthly report runs on the trading clock (D11)", () => {
  async function setSetting(key: string, value: string) {
    await env.prisma.setting.upsert({ where: { key }, create: { key, value }, update: { value } });
    await env.svc.settings.loadAll();
  }

  it("[D11] the monthly report waits for the configured time on trading day 1's clock", async () => {
    await setSetting('monthly_report_telegram_enabled', 'true');
    await setSetting('monthly_report_telegram_time', '03:00');
    expect({
      oct1At0400: env.svc.financeReport.shouldSendMonthlyTelegram(at(`${OCT1}T04:00`)),
      oct1At0600: env.svc.financeReport.shouldSendMonthlyTelegram(at(`${OCT1}T06:00`)),
      oct2At0300: env.svc.financeReport.shouldSendMonthlyTelegram(at('2026-10-02T03:00')),
    }).toEqual({ oct1At0400: false, oct1At0600: false, oct2At0300: true });
  });
});

describe('Amallar tarixi filters by trading day (D11)', () => {
  // USER_DEACTIVATED is not raised anywhere else in this file's world, so the
  // action filter isolates the three rows planted here.
  const rowAt = (local: string) =>
    env.prisma.auditLog.create({
      data: { userId: w.waiterIds.w1, action: 'USER_DEACTIVATED', entityType: 'User', metadata: {}, createdAt: at(local) },
    });
  const listed = async (query: string) =>
    (await w.admin.get(`/api/audit?action=USER_DEACTIVATED&pageSize=100&${query}`)).items.map((r: any) => r.id).sort();
  const row: Record<'late' | 'edge' | 'next', string> = { late: '', edge: '', next: '' };

  beforeAll(async () => {
    row.late = (await rowAt(`${NEXT}T02:00`)).id; // trading day EVE
    row.edge = (await rowAt(`${NEXT}T05:00`)).id; // exactly the start of trading day NEXT
    row.next = (await rowAt(`${NEXT}T09:00`)).id; // trading day NEXT
  });

  it('[D11] a row at 02:00 belongs to the evening before, whole days at both ends', async () => {
    expect({
      eve: await listed(`from=${EVE}&to=${EVE}`),
      next: await listed(`from=${NEXT}&to=${NEXT}`),
    }).toEqual({ eve: [row.late], next: [row.edge, row.next].sort() });
  });

  it('[D11] a row at exactly 05:00:00.000 is listed under one day only', async () => {
    const days = [EVE, NEXT];
    const owners = await Promise.all(days.map(async (d) => ((await listed(`from=${d}&to=${d}`)) as string[]).includes(row.edge)));
    expect(owners).toEqual([false, true]);
  });

  it('[D11] a filter with one bound keeps working', async () => {
    expect({
      fromOnly: await listed(`from=${NEXT}`),
      toOnly: await listed(`to=${EVE}`),
    }).toEqual({ fromOnly: [row.edge, row.next].sort(), toOnly: [row.late] });
  });

  it('[D11] a malformed or impossible day is a 400 VALIDATION, not a 500', async () => {
    const res = await Promise.all(['from=garbage', 'to=garbage', 'from=2026-02-30', 'to=2026-13-45'].map((q) =>
      w.admin.call('GET', `/api/audit?${q}`)));
    expect(res.map((r) => [r.status, r.body?.error?.code])).toEqual(Array(4).fill([400, 'VALIDATION']));
  });
});
