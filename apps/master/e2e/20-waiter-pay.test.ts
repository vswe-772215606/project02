/* eslint-disable @typescript-eslint/no-explicit-any */
// Xizmat haqi is the waiter's pay (money rules D16, D25): a payout is recorded,
// a negative one is cash taken back, and Maoshlar gives each waiter's month.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { at, boot, buildWorld, n, sale, setClock, type Env, type World } from './harness';

let env: Env;
let w: World;
const cash = (amount: number) => ({ payments: [{ method: 'CASH', amount }] });

async function clock(local: string) {
  setClock(at(local));
  await w.relogin(); // sessions last hours
}
const pay = (body: Record<string, unknown>) => w.admin.call('POST', '/api/finance/waiter-payouts', body);
const month = async (m: string) => {
  const r = await w.admin.get(`/api/finance/waiter-pay?month=${m}`);
  return { r, by: Object.fromEntries(r.waiters.map((x: any) => [x.waiterName, x])) as Record<string, any> };
};
const figures = (x: any) => ({ orderCount: x.orderCount, earned: n(x.earned), paid: n(x.paid), owed: n(x.owed) });

beforeAll(async () => {
  process.env.TZ = 'UTC';
  setClock(at('2026-09-28T09:00'));
  env = await boot('waiter-pay');
  w = await buildWorld(env.base);
  await env.prisma.setting.upsert({
    where: { key: 'waiter_pay_since' },
    update: { value: '2026-09-01' },
    create: { key: 'waiter_pay_since', value: '2026-09-01' },
  });
  await env.svc.settings.loadAll();

  await clock('2026-09-28T12:00');
  await sale(w, w.w1, [[w.items.osh, 1], [w.items.xizmat, 2]], cash(55000)); // Aziz, 10 000
  await clock('2026-10-01T12:00');
  await sale(w, w.w1, [[w.items.osh, 1], [w.items.xizmat, 2]], cash(55000)); // Aziz, 10 000
  await clock('2026-10-01T13:00');
  await sale(w, w.w2, [[w.items.osh, 1], [w.items.xizmat, 4]], { payments: [{ method: 'CARD', amount: 65000 }] }); // Bekzod, 20 000
  await clock('2026-10-05T12:00');
  await sale(w, w.w1, [[w.items.osh, 1], [w.items.xizmat, 3]], cash(60000)); // Aziz, 15 000
});

afterAll(async () => {
  await env.close();
});

describe('Waiter pay', () => {
  it('[issue 6][D16] a payout of Xizmat haqi to a waiter is recorded', async () => {
    await clock('2026-10-05T18:00');
    const r = await pay({ waiterId: w.waiterIds.w1, amount: 10000, note: 'Avans' });
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ amount: '10000', note: 'Avans', waiterName: 'Aziz' });
    const audit = await env.prisma.auditLog.findMany({ where: { action: 'WAITER_PAYOUT_RECORDED' as any } });
    expect(audit).toHaveLength(1);
    expect(audit[0]!.metadata).toMatchObject({ waiterId: w.waiterIds.w1, amount: '10000' });
  });

  it("[D25] Maoshlar gives each waiter's month: Ishlagan, Berilgan, Qoldiq", async () => {
    const oct = await month('2026-10');
    expect(figures(oct.by.Aziz)).toEqual({ orderCount: 2, earned: 25000, paid: 10000, owed: 25000 });
    expect(figures(oct.by.Bekzod)).toEqual({ orderCount: 1, earned: 20000, paid: 0, owed: 20000 });
    expect(figures(oct.r.totals)).toEqual({ orderCount: 3, earned: 45000, paid: 10000, owed: 45000 });
    expect(oct.r.since).toBe('2026-09-01');
    expect(oct.by.Aziz.payouts).toHaveLength(1);
    const sep = await month('2026-09');
    expect(figures(sep.by.Aziz)).toMatchObject({ earned: 10000, paid: 0, owed: 25000 });

    const { waiterPayService } = await import('../src/main/server/services/waiter-pay.service');
    const owed = Object.fromEntries((await waiterPayService.owedByWaiter()).map((x) => [x.waiterName, x.owed]));
    expect(owed).toEqual({ Aziz: '25000', Bekzod: '20000' });
  });

  it('[D16] partial payouts and an avans beyond what was earned both work', async () => {
    await clock('2026-10-31T20:00');
    expect((await pay({ waiterId: w.waiterIds.w1, amount: 15000 })).status).toBe(201);
    expect((await pay({ waiterId: w.waiterIds.w1, amount: 20000 })).status).toBe(201);
    const oct = await month('2026-10');
    expect(figures(oct.by.Aziz)).toMatchObject({ paid: 45000, owed: -10000 });
  });

  it('[D16] cash taken back is a negative payout', async () => {
    await clock('2026-10-31T20:30');
    const r = await pay({ waiterId: w.waiterIds.w1, amount: -10000, note: 'Qaytarib oldi' });
    expect(r.status).toBe(201);
    const oct = await month('2026-10');
    expect(figures(oct.by.Aziz)).toMatchObject({ paid: 35000, owed: 0 });
  });

  it('[D11] a payout at 03:00 on 1 November belongs to October', async () => {
    await clock('2026-11-01T03:00');
    expect((await pay({ waiterId: w.waiterIds.w2, amount: 20000 })).status).toBe(201);
    const oct = await month('2026-10');
    expect(figures(oct.by.Bekzod)).toMatchObject({ paid: 20000, owed: 0 });
    const nov = await month('2026-11');
    expect(n(nov.by.Bekzod.paid)).toBe(0);
  });

  it("[PRD 14 G3] a payout is whole so'm, not zero, and only to a waiter", async () => {
    const before = await env.prisma.waiterPayout.count();
    for (const amount of [0, 1000.5, '1 000']) {
      const r = await pay({ waiterId: w.waiterIds.w1, amount });
      expect(r.status, `amount ${JSON.stringify(amount)}`).toBe(400);
      expect(r.body.error.code).toBe('VALIDATION');
    }
    const adminId = (await env.prisma.user.findFirstOrThrow({ where: { username: 'admin' } })).id;
    const notWaiter = await pay({ waiterId: adminId, amount: 1000 });
    expect(notWaiter.status).toBe(400);
    expect(notWaiter.body.error.message).toBe('Maosh faqat ofitsiantga beriladi');
    expect((await pay({ waiterId: 'no-such-user', amount: 1000 })).status).toBe(404);
    expect(await env.prisma.waiterPayout.count()).toBe(before);
  });

  it('[D18] a waiter can neither read nor record payouts', async () => {
    expect((await w.w1.call('GET', '/api/finance/waiter-pay')).status).toBe(403);
    expect((await w.w1.call('POST', '/api/finance/waiter-payouts', { waiterId: w.waiterIds.w1, amount: 1000 })).status).toBe(403);
  });
});

describe('waiter_pay_since that cannot be read', () => {
  const setSince = async (value: string) => {
    await env.prisma.setting.update({ where: { key: 'waiter_pay_since' }, data: { value } });
    await env.svc.settings.loadAll();
  };
  // A payout dated BEFORE the start (30 Sep, Aziz 7 000): Qoldiq counts earnings and payouts from the same
  // start, so it must not lower Qoldiq; the month it falls in (September) still shows it as Berilgan.
  let early: { id: string };
  beforeAll(async () => {
    early = await env.prisma.waiterPayout.create({
      data: {
        waiterId: w.waiterIds.w1,
        createdById: (await env.prisma.user.findFirstOrThrow({ where: { username: 'admin' } })).id,
        amount: 7000,
        note: 'Sentabrdagi avans',
        paidAt: at('2026-09-30T12:00'),
      },
    });
  });
  afterAll(async () => {
    await env.prisma.waiterPayout.delete({ where: { id: early.id } });
    await setSince('2026-09-01');
  });

  it.each([['empty', ''], ['malformed', '2026-13-45'], ['not a date', 'abc']])(
    '[D25] a %s value counts from the first day of the current trading month, warns once, never from 2000',
    async (_name, value) => {
      await clock('2026-10-31T20:00');
      await setSince(value);
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      try {
        const first = await month('2026-10');
        expect(first.r.since).toBe('2026-10-01');
        // Aziz: earned since 1 Oct 10 000 + 15 000 = 25 000; payouts since 1 Oct 10 000 + 15 000 + 20 000 - 10 000
        // = 35 000 (the 7 000 of 30 Sep is excluded); Qoldiq = 25 000 - 35 000 = -10 000. Bekzod: 20 000 - 20 000 = 0.
        expect(n(first.by.Aziz.owed)).toBe(-10000);
        expect(n(first.by.Bekzod.owed)).toBe(0);
        // The same figures as an explicit first-of-month value: September's earnings and payouts are not counted.
        await setSince('2026-10-01');
        const explicit = await month('2026-10');
        expect(figures(first.by.Aziz)).toEqual(figures(explicit.by.Aziz));
        expect(figures(first.r.totals)).toEqual(figures(explicit.r.totals));
        // The month's own Berilgan stays the month's payouts: September holds the 7 000.
        expect(n((await month('2026-09')).by.Aziz.paid)).toBe(7000);
        const { waiterPayService } = await import('../src/main/server/services/waiter-pay.service');
        expect(Object.fromEntries((await waiterPayService.owedByWaiter()).map((x) => [x.waiterName, x.owed]))).toEqual({ Aziz: '-10000' });
        await setSince(value);
        await month('2026-10');
        const mine = warn.mock.calls.filter((c) => String(c[0]).includes('waiter_pay_since'));
        expect(mine).toHaveLength(1);
      } finally {
        warn.mockRestore();
      }
    },
  );

  it('[D25] with a valid start Qoldiq also ignores a payout dated before it', async () => {
    await clock('2026-10-31T20:00');
    await setSince('2026-10-01');
    const oct = await month('2026-10');
    expect(n(oct.by.Aziz.owed)).toBe(-10000);
    await setSince('2026-09-01'); // start earlier: the 7 000 now counts, and so do September's earnings
    const sep = await month('2026-10');
    expect(n(sep.by.Aziz.owed)).toBe(-7000); // earned 35 000 - paid (35 000 + 7 000)
  });
});
