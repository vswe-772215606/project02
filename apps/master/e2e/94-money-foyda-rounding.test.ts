/* eslint-disable @typescript-eslint/no-explicit-any */
// Foyda in the ledger's words is the profit figure, to the so'm, even when a day's Tan narx is not a whole
// number. A line's Tan narx is paid / quantity, so a day can cost 25 000.5: pnl.profit rounds
// Sotuv - Tan narx - Xarajat once (45 000 - 25 000.5 = 19 999.5 -> 20 000); money.foyda must say the same.
// Every other figure of the ledger is whole here, so the only thing that can differ is that rounding.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { at, boot, buildWorld, capturePrints, sale, setClock, type Env, type World } from './harness';

const printer = capturePrints();
let env: Env;
let w: World;
const D = '2026-10-20';
const day = () => env.svc.time.tradingDayStart(D);

beforeAll(async () => {
  setClock(at(`${D}T09:00`));
  env = await boot('foyda-rounding');
  w = await buildWorld(env.base);
  setClock(at(`${D}T11:00`));
  const bill = await sale(w, w.w1, [[w.items.osh, 1]], { payments: [{ method: 'CASH', amount: 45000 }] });
  // The Tan narx of the one Osh is 25 000.5 (the half so'm a paid / quantity split leaves).
  await env.prisma.orderLine.updateMany({ where: { orderId: bill.id, isCanceled: false }, data: { cogsSnapshot: 25000.5 } });
});
afterAll(async () => {
  printer.restore();
  await env?.close();
});

describe('money.foyda is pnl.profit when the day cost ends in .5', () => {
  it('day: Sotuv 45 000, Tan narx 25 000.5 -> pnl.profit 20 000 and money.foyda the same string', async () => {
    const L = await env.svc.reports.dailyLedger(D);
    expect({ profit: L.pnl.profit, foyda: L.money.foyda }).toEqual({ profit: '20000', foyda: '20000' });
  });

  it('day: money.tanNarx is the cost that makes Sotuv - Tan narx - Xarajat = Foyda (25 000), while pnl.cogs keeps the rounded 25 001', async () => {
    const L = await env.svc.reports.dailyLedger(D);
    const m = L.money;
    expect({ tanNarx: m.tanNarx, cogs: L.pnl.cogs, xarajat: m.xarajat }).toEqual({ tanNarx: '25000', cogs: '25001', xarajat: '0' });
    expect(Number(m.sotuv) - Number(m.tanNarx) - Number(m.xarajat)).toBe(Number(m.foyda));
  });

  it('month: the day row and the month total both agree', async () => {
    const m = await env.svc.reports.monthly(day());
    const row = m.daily.find((r: any) => r.date === D)!;
    expect({
      row: [row.pnl.profit, row.money.foyda],
      total: [m.totals.salesBasedProfit, m.totals.money.foyda],
    }).toEqual({ row: ['20000', '20000'], total: ['20000', '20000'] });
  });

  it('range (Umumiy): pnl.profit and money.foyda agree', async () => {
    const s = await env.svc.reports.summary({ from: day(), to: day() });
    expect([s.pnl.profit, s.money.foyda]).toEqual(['20000', '20000']);
  });
});
