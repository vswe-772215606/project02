/* eslint-disable @typescript-eslint/no-explicit-any */
// The range report (Umumiy) and the month take their figures from the bills, as the day does, and a
// total shown under rows is the sum of those rows. Menu prices: Osh 45 000 (tan narx 25 000), Somsa
// 8 000 (4 000), Xizmat haqi 5 000 (SERVICE, no tan narx).
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { at, boot, buildWorld, capturePrints, moneyWords, sale, setClock, type Env, type World } from './harness';

const printer = capturePrints();
let env: Env;
let w: World;
const D1 = '2026-11-10';
const D2 = '2026-11-11';
const dayWords = async (day: string) => moneyWords((await env.svc.reports.dailyLedger(day)).money);
const rangeWords = async (from: string, to: string) =>
  moneyWords((await env.svc.reports.summary({ from: env.svc.time.tradingDayStart(from), to: env.svc.time.tradingDayStart(to) })).money);
const moveTo = async (local: string) => {
  setClock(at(local));
  await w.relogin();
};

beforeAll(async () => {
  setClock(at(`${D1}T09:00`));
  env = await boot('range-month-totals');
  w = await buildWorld(env.base);
});
afterAll(async () => {
  printer.restore();
  await env?.close();
});

describe('[L3] the range report takes Sotuv from the bills', () => {
  // D1: bill 1 Osh x2 (90 000) + Xizmat haqi x2 (10 000), Chegirma 10 000, paid 90 000 naqd;
  //     bill 2 Somsa x3 (24 000), paid 24 000 karta.
  //     Sotuv 90 000 - 10 000 + 24 000 = 104 000; Xizmat haqi 10 000; Tan narx 2 x 25 000 + 3 x 4 000 = 62 000;
  //     Kirim naqd 90 000, karta 24 000; Kassa 90 000; Foyda 104 000 - 62 000 = 42 000.
  // D2: bill 3 Osh x1 + Somsa x1 (53 000) + Xizmat haqi x1 (5 000), paid 58 000 naqd.
  //     Sotuv 53 000; Xizmat haqi 5 000; Tan narx 29 000; Kirim naqd 58 000; Kassa 58 000; Foyda 24 000.
  const d1 = {
    sotuv: 104000, xizmatHaqi: 10000, tanNarx: 62000,
    kirim: { naqd: 90000, karta: 24000, jami: 114000 }, chiqim: { naqd: 0, karta: 0, jami: 0 },
    xarajat: 0, kassa: 90000, foyda: 42000,
  };
  const d2 = {
    sotuv: 53000, xizmatHaqi: 5000, tanNarx: 29000,
    kirim: { naqd: 58000, karta: 0, jami: 58000 }, chiqim: { naqd: 0, karta: 0, jami: 0 },
    xarajat: 0, kassa: 58000, foyda: 24000,
  };
  // The two days added word by word.
  const both = {
    sotuv: 157000, xizmatHaqi: 15000, tanNarx: 91000,
    kirim: { naqd: 148000, karta: 24000, jami: 172000 }, chiqim: { naqd: 0, karta: 0, jami: 0 },
    xarajat: 0, kassa: 148000, foyda: 66000,
  };

  beforeAll(async () => {
    await moveTo(`${D1}T12:00`);
    await sale(w, w.w1, [[w.items.osh, 2], [w.items.xizmat, 2]], {
      discountAmount: 10000, discountReason: 'Doimiy mijoz', payments: [{ method: 'CASH', amount: 90000 }],
    });
    await sale(w, w.w2, [[w.items.somsa, 3]], { payments: [{ method: 'CARD', amount: 24000 }] });
    await moveTo(`${D2}T12:00`);
    await sale(w, w.w1, [[w.items.osh, 1], [w.items.somsa, 1], [w.items.xizmat, 1]], { payments: [{ method: 'CASH', amount: 58000 }] });
  });

  it("a sold dish's kind cannot be changed: 409 in Uzbek, the dish unchanged", async () => {
    const r = await w.admin.call('PATCH', `/api/menu/items/${w.items.somsa}`, { kind: 'SERVICE' });
    expect([r.status, r.body?.error?.code]).toEqual([409, 'DISH_SOLD_KIND_LOCKED']);
    expect(r.body.error.message).toBe("Bu taom sotilgan. Turini o'zgartirib bo'lmaydi — yangi taom qo'shing.");
    expect((await env.prisma.menuItem.findUniqueOrThrow({ where: { id: w.items.somsa } })).kind).toBe('FOOD');
    // Sending the kind it already has, with another field, is an ordinary save.
    expect((await w.admin.call('PATCH', `/api/menu/items/${w.items.somsa}`, { kind: 'FOOD', name: 'Somsa' })).status).toBe(200);
  });

  it('a range over two days equals the sum of its two day ledgers on every money word', async () => {
    expect({ d1: await dayWords(D1), d2: await dayWords(D2) }).toEqual({ d1, d2 });
    expect(await rangeWords(D1, D2)).toEqual(both);
  });

  it('a dish whose kind was edited before the guard (old data) moves no past Sotuv: the range still equals its days', async () => {
    await env.prisma.menuItem.update({ where: { id: w.items.somsa }, data: { kind: 'SERVICE' } });
    try {
      expect({ d1: await dayWords(D1), d2: await dayWords(D2) }).toEqual({ d1, d2 });
      expect(await rangeWords(D1, D2)).toEqual(both);
      const s = await env.svc.reports.summary({ from: env.svc.time.tradingDayStart(D1), to: env.svc.time.tradingDayStart(D2) });
      // The Foyda card's lines read the bills too: Ovqat jami 90 000 + 24 000 + 53 000 = 167 000, - Chegirma 10 000 = Sotuv.
      expect({ grossRevenue: s.pnl.grossRevenue, discount: s.pnl.discount, revenue: s.pnl.revenue, cogs: s.pnl.cogs, profit: s.pnl.profit })
        .toEqual({ grossRevenue: '167000', discount: '10000', revenue: '157000', cogs: '91000', profit: '66000' });
    } finally {
      await env.prisma.menuItem.update({ where: { id: w.items.somsa }, data: { kind: 'FOOD' } });
    }
  });
});

describe('[L4] a month total is the sum of the rows it shows; a day prints one Tan narx', () => {
  // 1 and 2 Dec: one Osh each, 45 000 naqd, its Tan narx planted at 25 000.5 (a paid / quantity split).
  // Each day: pnl.profit 45 000 - 25 000.5 = 19 999.5 -> 20 000; money.tanNarx 45 000 - 20 000 = 25 000.
  // The month under the two rows: Tan narx 25 000 + 25 000 = 50 000, Foyda 20 000 + 20 000 = 40 000
  // (rounded once it would read 50 001 and 39 999).
  const M1 = '2026-12-01';
  const M2 = '2026-12-02';
  beforeAll(async () => {
    for (const day of [M1, M2]) {
      await moveTo(`${day}T12:00`);
      const bill = await sale(w, w.w1, [[w.items.osh, 1]], { payments: [{ method: 'CASH', amount: 45000 }] });
      await env.prisma.orderLine.updateMany({ where: { orderId: bill.id, isCanceled: false }, data: { cogsSnapshot: 25000.5 } });
    }
  });

  it('the month: each row 25 000 / 20 000, and Jami is their sum, 50 000 / 40 000, on every word', async () => {
    const month = await w.owner.get('/api/reports/monthly?month=2026-12');
    const rows = month.daily.filter((r: any) => r.date === M1 || r.date === M2).map((r: any) => moneyWords(r.money));
    const row = {
      sotuv: 45000, xizmatHaqi: 0, tanNarx: 25000,
      kirim: { naqd: 45000, karta: 0, jami: 45000 }, chiqim: { naqd: 0, karta: 0, jami: 0 },
      xarajat: 0, kassa: 45000, foyda: 20000,
    };
    expect(rows).toEqual([row, row]);
    expect(moneyWords(month.totals.money)).toEqual({
      sotuv: 90000, xizmatHaqi: 0, tanNarx: 50000,
      kirim: { naqd: 90000, karta: 0, jami: 90000 }, chiqim: { naqd: 0, karta: 0, jami: 0 },
      xarajat: 0, kassa: 90000, foyda: 40000,
    });
    // The Telegram /oylik message reads the same Jami.
    const msg: string = env.svc.telegram.formatMonthlyMessage(await env.svc.reports.monthly(env.svc.time.tradingDayStart(M1)));
    expect(msg).toContain('40 000');
    expect(msg).toContain('50 000');
  });

  it("Kunlik moliya's dish table: Jami's Tan narx is money.tanNarx, and a Yaxlitlash farqi row makes the dishes add up to it", async () => {
    const d = await w.admin.get(`/api/finance/daily?date=${M1}`);
    // The dish row rounds its own 25 000.5 to 25 001 (its Ustama 19 999.5 -> 20 000).
    expect(d.mealSales.map((r: any) => [r.cogs, r.profit])).toEqual([['25001', '20000']]);
    expect(d.money.tanNarx).toBe('25000');
    // Jami: Ovqat jami 45 000, Tan narx 25 000 (= money.tanNarx), Ustama 45 000 - 25 000 = 20 000.
    // Yaxlitlash farqi: Tan narx 25 000 - 25 001 = -1, Ustama 20 000 - 20 000 = 0.
    expect(d.mealSalesTotal).toEqual({ qty: 1, revenue: '45000', cogs: '25000', profit: '20000', rounding: { cogs: '-1', profit: '0' } });
  });

  it('a day without a rounding gap sends no Yaxlitlash farqi row', async () => {
    const d = await w.admin.get(`/api/finance/daily?date=${D2}`);
    expect(d.mealSalesTotal.cogs).toBe(d.money.tanNarx);
    expect(d.mealSalesTotal.rounding).toBeNull();
  });

  it("Umumiy's category table: Jami's Tan narx is money.tanNarx, with the rows' gap on its own line", async () => {
    const s = await env.svc.reports.summary({ from: env.svc.time.tradingDayStart(M1), to: env.svc.time.tradingDayStart(M1) });
    // The Taomlar row rounds 25 000.5 -> 25 001 and its Ustama 19 999.5 -> 20 000; money.tanNarx is 25 000.
    expect(s.incomes.byMenuCategory.map((r: any) => [r.cogs, r.profit])).toEqual([['25001', '20000']]);
    expect(s.incomes.totals).toEqual({ qty: 1, revenue: '45000', cogs: s.money.tanNarx, profit: '20000', rounding: { cogs: '-1', profit: '0' } });
    expect(s.money.tanNarx).toBe('25000');
  });
});
