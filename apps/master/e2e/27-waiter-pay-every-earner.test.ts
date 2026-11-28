/* eslint-disable @typescript-eslint/no-explicit-any */
// Maoshlar lists everyone who earned Xizmat haqi, whatever their role: an OWNER can take a bill, and
// that Xizmat haqi is in the ledger and in Kassa, so it must be in someone's Ishlagan too.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { at, boot, buildWorld, capturePrints, n, openOrder, sale, sendOrder, setClock, type Env, type World } from './harness';

const printer = capturePrints();
let env: Env;
let w: World;
let ownerName: string;
let adminName: string;

beforeAll(async () => {
  setClock(at('2026-11-02T09:00'));
  env = await boot('waiter-pay-every-earner');
  w = await buildWorld(env.base);
  await env.prisma.setting.upsert({
    where: { key: 'waiter_pay_since' },
    update: { value: '2026-11-01' },
    create: { key: 'waiter_pay_since', value: '2026-11-01' },
  });
  await env.svc.settings.loadAll();
  ownerName = (await env.prisma.user.findFirstOrThrow({ where: { username: 'owner' } })).fullName;
  adminName = (await env.prisma.user.findFirstOrThrow({ where: { username: 'admin' } })).fullName;

  setClock(at('2026-11-02T12:00'));
  await w.relogin();
  // Aziz (WAITER): Osh 45 000 + Xizmat haqi 2 x 5 000 = 10 000.
  await sale(w, w.w1, [[w.items.osh, 1], [w.items.xizmat, 2]], { payments: [{ method: 'CASH', amount: 55000 }] });
  // The OWNER takes a bill himself: Osh 45 000 + Xizmat haqi 3 x 5 000 = 15 000.
  setClock(at('2026-11-03T12:00'));
  await w.relogin();
  const id = await openOrder(w.owner, w.nextTable(), [[w.items.osh, 1], [w.items.xizmat, 3]]);
  await sendOrder(w.owner, id);
  await w.admin.post(`/api/orders/${id}/confirm`, { payments: [{ method: 'CASH', amount: 60000 }] });
});
afterAll(async () => {
  printer.restore();
  await env?.close();
});

describe('[L6] everyone who earned a service charge is listed', () => {
  // Month Xizmat haqi = 10 000 (Aziz) + 15 000 (the owner's bill) = 25 000.
  it("a bill taken by the OWNER appears under the OWNER's name, and Σ Ishlagan = the month's Xizmat haqi", async () => {
    const pay = await w.admin.get('/api/finance/waiter-pay?month=2026-11');
    const by = Object.fromEntries(pay.waiters.map((x: any) => [x.waiterName, x]));
    expect({ orderCount: by[ownerName]?.orderCount, earned: by[ownerName]?.earned, owed: by[ownerName]?.owed }).toEqual({ orderCount: 1, earned: '15000', owed: '15000' });
    expect({ earned: by.Aziz.earned, owed: by.Aziz.owed }).toEqual({ earned: '10000', owed: '10000' });
    // An ADMIN who earned nothing is not a row.
    expect(by[adminName]).toBeUndefined();

    const month = await w.owner.get('/api/reports/monthly?month=2026-11');
    expect(n(month.totals.money.xizmatHaqi)).toBe(25000);
    expect(n(pay.totals.earned)).toBe(25000);
    expect(pay.waiters.reduce((s: number, x: any) => s + n(x.earned), 0)).toBe(n(month.totals.money.xizmatHaqi));
  });

  it("the close's unpaid figure counts the owner's Xizmat haqi too", async () => {
    const { waiterPayService } = await import('../src/main/server/services/waiter-pay.service');
    const owed = Object.fromEntries((await waiterPayService.owedByWaiter()).map((x) => [x.waiterName, x.owed]));
    expect(owed).toEqual({ Aziz: '10000', [ownerName]: '15000' });
  });

  // The owner earned 15 000 and is paid 6 000: Qoldiq 15 000 - 6 000 = 9 000. An admin who earned
  // nothing still cannot be paid.
  it('an owner who earned Xizmat haqi can be paid it; an admin who earned nothing cannot', async () => {
    const ownerId = (await env.prisma.user.findFirstOrThrow({ where: { username: 'owner' } })).id;
    const adminId = (await env.prisma.user.findFirstOrThrow({ where: { username: 'admin' } })).id;
    const before = await env.prisma.waiterPayout.count();
    const refused = await w.admin.call('POST', '/api/finance/waiter-payouts', { waiterId: adminId, amount: 1000 });
    expect({ status: refused.status, message: refused.body.error?.message }).toEqual({ status: 400, message: 'Maosh faqat ofitsiantga beriladi' });
    const paid = await w.admin.call('POST', '/api/finance/waiter-payouts', { waiterId: ownerId, amount: 6000 });
    expect(paid.status).toBe(201);
    expect(await env.prisma.waiterPayout.count()).toBe(before + 1);
    const pay = await w.admin.get('/api/finance/waiter-pay?month=2026-11');
    const row = pay.waiters.find((x: any) => x.waiterName === ownerName);
    expect({ earned: row.earned, paid: row.paid, owed: row.owed }).toEqual({ earned: '15000', paid: '6000', owed: '9000' });
  });
});
