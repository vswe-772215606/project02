/* eslint-disable @typescript-eslint/no-explicit-any */
// Waiters are paid by the week, not by the month (seen on the till, 2026-12): Maoshlar
// answers for any run of trading days, and a payout names the days it pays for. It is
// counted on the last of those days in Maoshlar, and on the day the cash left in the ledger.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { at, boot, buildWorld, n, sale, setClock, type Env, type World } from './harness';

let env: Env;
let w: World;
const cash = (amount: number) => ({ payments: [{ method: 'CASH', amount }] });

async function clock(local: string) {
  setClock(at(local));
  await w.relogin(); // sessions last hours
}
const pay = (body: Record<string, unknown>) => w.admin.call('POST', '/api/finance/waiter-payouts', body);
const range = async (from: string, to: string) => {
  const r = await w.admin.get(`/api/finance/waiter-pay?from=${from}&to=${to}`);
  return { r, by: Object.fromEntries(r.waiters.map((x: any) => [x.waiterName, x])) as Record<string, any> };
};
const figures = (x: any) => ({ orderCount: x.orderCount, earned: n(x.earned), paid: n(x.paid), due: n(x.due), owed: n(x.owed) });
const setSince = async (value: string) => {
  await env.prisma.setting.upsert({ where: { key: 'waiter_pay_since' }, update: { value }, create: { key: 'waiter_pay_since', value } });
  await env.svc.settings.loadAll();
};

// Monday 5 October to Sunday 11 October 2026, and the week after it.
const WEEK_A = ['2026-10-05', '2026-10-11'] as const;
const WEEK_B = ['2026-10-12', '2026-10-18'] as const;
const weekA = { periodFrom: WEEK_A[0], periodTo: WEEK_A[1] };

beforeAll(async () => {
  process.env.TZ = 'UTC';
  setClock(at('2026-10-05T09:00'));
  env = await boot('waiter-pay-range');
  w = await buildWorld(env.base);
  await setSince('2026-10-01');

  // Xizmat is 5 000 a piece. Week A: Aziz 10 000 + 15 000 + 5 000, Bekzod 20 000 + 10 000.
  await clock('2026-10-06T12:00');
  await sale(w, w.w1, [[w.items.osh, 1], [w.items.xizmat, 2]], cash(55000));
  await clock('2026-10-08T12:00');
  await sale(w, w.w1, [[w.items.osh, 1], [w.items.xizmat, 3]], cash(60000));
  await sale(w, w.w2, [[w.items.osh, 1], [w.items.xizmat, 4]], cash(65000));
  await clock('2026-10-11T02:00'); // the night of Saturday the 10th
  await sale(w, w.w1, [[w.items.osh, 1], [w.items.xizmat, 1]], cash(50000));
  await clock('2026-10-12T04:00'); // before 05:00: still Sunday the 11th, still week A
  await sale(w, w.w2, [[w.items.osh, 1], [w.items.xizmat, 2]], cash(55000));
  // Week B: Aziz 10 000.
  await clock('2026-10-13T12:00');
  await sale(w, w.w1, [[w.items.osh, 1], [w.items.xizmat, 2]], cash(55000));
});

afterAll(async () => {
  await env.close();
});

describe('Waiter pay for a range of days', () => {
  it('gives each waiter Ishlagan for the days asked for, by trading day', async () => {
    const a = await range(...WEEK_A);
    expect(a.r).toMatchObject({ from: WEEK_A[0], to: WEEK_A[1], month: null, since: '2026-10-01' });
    expect(figures(a.by.Aziz)).toEqual({ orderCount: 3, earned: 30000, paid: 0, due: 30000, owed: 40000 });
    expect(figures(a.by.Bekzod)).toEqual({ orderCount: 2, earned: 30000, paid: 0, due: 30000, owed: 30000 });
    expect(figures(a.r.totals)).toEqual({ orderCount: 5, earned: 60000, paid: 0, due: 60000, owed: 70000 });

    const b = await range(...WEEK_B);
    expect(figures(b.by.Aziz)).toEqual({ orderCount: 1, earned: 10000, paid: 0, due: 10000, owed: 40000 });
    expect(figures(b.by.Bekzod)).toMatchObject({ orderCount: 0, earned: 0, due: 0 });
  });

  it('a single day is a range', async () => {
    const day = await range('2026-10-08', '2026-10-08');
    expect(figures(day.by.Aziz)).toMatchObject({ orderCount: 1, earned: 15000 });
    expect(figures(day.by.Bekzod)).toMatchObject({ orderCount: 1, earned: 20000 });
  });

  it('a payout recorded for a range is its Berilgan, even when it is paid after the range ended', async () => {
    await clock('2026-10-13T18:00'); // Tuesday of week B
    const r = await pay({ waiterId: w.waiterIds.w1, amount: 25000, note: 'Haftalik', ...weekA });
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ amount: '25000', waiterName: 'Aziz', note: 'Haftalik', ...weekA });

    const a = await range(...WEEK_A);
    expect(figures(a.by.Aziz)).toEqual({ orderCount: 3, earned: 30000, paid: 25000, due: 5000, owed: 15000 });
    expect(a.by.Aziz.payouts).toHaveLength(1);
    expect(a.by.Aziz.payouts[0]).toMatchObject({ amount: '25000', ...weekA });
    expect(figures(a.r.totals)).toMatchObject({ paid: 25000, due: 35000 });

    // The week it was paid in does not count it.
    const b = await range(...WEEK_B);
    expect(figures(b.by.Aziz)).toMatchObject({ earned: 10000, paid: 0, due: 10000, owed: 15000 });
    expect(b.by.Aziz.payouts).toHaveLength(0);
  });

  it('the audit row carries the days it was paid for', async () => {
    const audit = await env.prisma.auditLog.findMany({ where: { action: 'WAITER_PAYOUT_RECORDED' as any } });
    expect(audit).toHaveLength(1);
    expect(audit[0]!.metadata).toMatchObject({ waiterId: w.waiterIds.w1, amount: '25000', ...weekA });
  });

  it('the cash ledger counts the same payout on the day the cash left the till', async () => {
    const paidDay = await env.svc.reports.dailyLedger('2026-10-13');
    expect(n(paidDay.outflow.waiterPayouts)).toBe(25000);
    expect(paidDay.lines.waiterPayouts).toHaveLength(1);
    const lastDayOfRange = await env.svc.reports.dailyLedger('2026-10-11');
    expect(n(lastDayOfRange.outflow.waiterPayouts)).toBe(0);
  });

  it('a payout that names no days belongs to the day it was paid', async () => {
    await clock('2026-10-13T18:30');
    const r = await pay({ waiterId: w.waiterIds.w1, amount: 4000, note: 'Avans' });
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ periodFrom: null, periodTo: null });

    expect(figures((await range(...WEEK_B)).by.Aziz)).toMatchObject({ paid: 4000, due: 6000, owed: 11000 });
    expect(figures((await range(...WEEK_A)).by.Aziz)).toMatchObject({ paid: 25000, due: 5000, owed: 11000 });
  });

  it('a range counts a payout whose period ends inside it', async () => {
    const wider = await range('2026-10-01', '2026-10-11');
    expect(figures(wider.by.Aziz)).toMatchObject({ earned: 30000, paid: 25000, due: 5000 });
    expect(wider.by.Aziz.overlaps).toHaveLength(0);
  });

  it('days paid as part of a longer period are not Berilgan, and are listed as an overlap', async () => {
    const inside = await range('2026-10-08', '2026-10-09');
    expect(figures(inside.by.Aziz)).toMatchObject({ earned: 15000, paid: 0, due: 15000 });
    expect(inside.by.Aziz.payouts).toHaveLength(0);
    expect(inside.by.Aziz.overlaps).toHaveLength(1);
    expect(inside.by.Aziz.overlaps[0]).toMatchObject({ amount: '25000', ...weekA });
    expect(inside.by.Bekzod.overlaps).toHaveLength(0);
    // The range the payout was recorded for has no overlap: it is Berilgan there.
    expect((await range(...WEEK_A)).by.Aziz.overlaps).toHaveLength(0);
    // A range wholly before the period has none either.
    expect((await range('2026-10-01', '2026-10-04')).by.Aziz.overlaps).toHaveLength(0);
  });

  it('cash taken back for a range lowers its Berilgan', async () => {
    await clock('2026-10-13T19:00');
    const r = await pay({ waiterId: w.waiterIds.w1, amount: -5000, note: 'Ortiqcha berilgan', ...weekA });
    expect(r.status).toBe(201);
    const a = await range(...WEEK_A);
    expect(figures(a.by.Aziz)).toMatchObject({ paid: 20000, due: 10000, owed: 16000 });
    expect(a.by.Aziz.payouts).toHaveLength(2);
  });

  it('more given than the range earned is a negative remainder', async () => {
    await clock('2026-10-13T19:30');
    expect((await pay({ waiterId: w.waiterIds.w2, amount: 35000, ...weekA })).status).toBe(201);
    const a = await range(...WEEK_A);
    expect(figures(a.by.Bekzod)).toEqual({ orderCount: 2, earned: 30000, paid: 35000, due: -5000, owed: -5000 });
  });

  it('the month is the same answer as its first to its last day', async () => {
    const month = await w.admin.get('/api/finance/waiter-pay?month=2026-10');
    expect(month).toMatchObject({ month: '2026-10', from: '2026-10-01', to: '2026-10-31' });
    const days = await range('2026-10-01', '2026-10-31');
    expect(month.waiters.map(figures)).toEqual(days.r.waiters.map(figures));
    const aziz = month.waiters.find((x: any) => x.waiterName === 'Aziz');
    expect(figures(aziz)).toEqual({ orderCount: 4, earned: 40000, paid: 24000, due: 16000, owed: 16000 });
    // Asked for nothing, the server answers for the current trading month.
    expect(await w.admin.get('/api/finance/waiter-pay')).toMatchObject({ month: '2026-10', from: '2026-10-01', to: '2026-10-31' });
  });

  it('the unpaid figure of the day close follows the same rule', async () => {
    const { waiterPayService } = await import('../src/main/server/services/waiter-pay.service');
    const owed = Object.fromEntries((await waiterPayService.owedByWaiter()).map((x) => [x.waiterName, x.owed]));
    expect(owed).toEqual({ Aziz: '16000', Bekzod: '-5000' });
  });

  it('refuses a period that is half given, backwards, not a day, or ends after today', async () => {
    await clock('2026-10-13T20:00');
    const bad = async (body: Record<string, unknown>) => {
      const r = await pay({ waiterId: w.waiterIds.w1, amount: 1000, ...body });
      return { status: r.status, code: r.body?.error?.code };
    };
    const refused = { status: 400, code: 'VALIDATION' };
    expect(await bad({ periodFrom: '2026-10-05' })).toEqual(refused);
    expect(await bad({ periodTo: '2026-10-11' })).toEqual(refused);
    expect(await bad({ periodFrom: '2026-10-11', periodTo: '2026-10-05' })).toEqual(refused);
    expect(await bad({ periodFrom: '2026-10-05', periodTo: '2026-10-32' })).toEqual(refused);
    expect(await bad({ periodFrom: '2026-10-12', periodTo: '2026-10-14' })).toEqual(refused); // today is the 13th
    // Today itself is allowed: a week is paid on its last evening.
    expect((await pay({ waiterId: w.waiterIds.w1, amount: 1000, periodFrom: '2026-10-12', periodTo: '2026-10-13' })).status).toBe(201);
    expect(await env.prisma.waiterPayout.count()).toBe(5);
  });

  it('refuses a range that is half given, backwards, not a day, or longer than a year', async () => {
    const status = async (query: string) => (await w.admin.call('GET', `/api/finance/waiter-pay?${query}`)).status;
    expect(await status('from=2026-10-05')).toBe(400);
    expect(await status('to=2026-10-11')).toBe(400);
    expect(await status('from=2026-10-11&to=2026-10-05')).toBe(400);
    expect(await status('from=2026-02-30&to=2026-03-05')).toBe(400);
    expect(await status('from=2025-01-01&to=2026-10-13')).toBe(400);
    expect(await status('from=2025-10-14&to=2026-10-13')).toBe(200);
  });

  it('a waiter cannot read or record it', async () => {
    expect((await w.w1.call('GET', `/api/finance/waiter-pay?from=${WEEK_A[0]}&to=${WEEK_A[1]}`)).status).toBe(403);
    expect((await w.w1.call('POST', '/api/finance/waiter-payouts', { waiterId: w.waiterIds.w1, amount: 1000, ...weekA })).status).toBe(403);
  });

  it('Qoldiq leaves out a payout for days before the pay start, as it leaves out what those days earned', async () => {
    // From Monday the 12th on: Aziz earned 10 000, and of his payouts only the avans (4 000, no period,
    // paid on the 13th) and the 1 000 for the 12th-13th count; the week A rows end on the 11th.
    await setSince('2026-10-12');
    const b = await range(...WEEK_B);
    expect(figures(b.by.Aziz)).toMatchObject({ earned: 10000, paid: 5000, due: 5000, owed: 5000 });
    // Bekzod earned nothing since the 12th and his only payout was for week A: nothing owed either way.
    expect(n(b.by.Bekzod.owed)).toBe(0);
    await setSince('2026-10-01');
  });
});
