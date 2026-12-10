/* eslint-disable @typescript-eslint/no-explicit-any */
import { request } from 'http';
// Waiter pay, line edits, PIN login and who can see profit (F2, F31, F52, C44).
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { Api, boot, buildWorld, capturePrints, n, openOrder, sale, sendOrder, setClock, type Env, type World } from './harness';

const printer = capturePrints();
let env: Env;
let w: World;

beforeAll(async () => {
  env = await boot('staff');
  w = await buildWorld(env.base);
});
afterAll(async () => {
  printer.restore();
  await env?.close();
});

/** A PIN login from another phone on the LAN: a second loopback source address. */
function loginPinFrom(localAddress: string, pin: string): Promise<{ status: number; body: any }> {
  const url = new URL('/api/auth/login-pin', env.base);
  const payload = JSON.stringify({ pin });
  return new Promise((resolve, reject) => {
    const req = request({
      host: url.hostname,
      port: url.port,
      path: url.pathname,
      method: 'POST',
      localAddress,
      headers: { 'content-type': 'application/json', 'content-length': Buffer.byteLength(payload) },
    }, (res) => {
      let text = '';
      res.setEncoding('utf8');
      res.on('data', (chunk: string) => { text += chunk; });
      res.on('end', () => resolve({ status: res.statusCode ?? 0, body: text ? JSON.parse(text) : null }));
    });
    req.on('error', reject);
    req.end(payload);
  });
}

describe('Waiter pay and line edits', () => {
  it('[issue 24] a waiter cannot remove the Xizmat haqi line from a sent order', async () => {
    const id = await openOrder(w.w1, w.nextTable(), [[w.items.osh, 1], [w.items.xizmat, 3]]);
    await sendOrder(w.w1, id);
    const line = await env.prisma.orderLine.findFirstOrThrow({ where: { orderId: id, menuItemId: w.items.xizmat } });
    const r = await w.w1.call('POST', `/api/orders/${id}/lines/${line.id}/cancel`, {});
    // Osh 45 000 + Xizmat haqi 15 000: the bill closes whole.
    const confirmed = await w.admin.post(`/api/orders/${id}/confirm`, { payments: [{ method: 'CASH', amount: 60000 }] });
    expect({ status: r.status, code: r.body.error.code, xizmat: confirmed.serviceChargeSnapshot })
      .toEqual({ status: 403, code: 'FORBIDDEN', xizmat: 15000 });
  });

  it('the admin takes Xizmat haqi off a sent bill: it closes for the food alone and the waiter earns nothing on it', async () => {
    const id = await openOrder(w.w1, w.nextTable(), [[w.items.osh, 1], [w.items.xizmat, 3]]);
    await sendOrder(w.w1, id);
    const line = await env.prisma.orderLine.findFirstOrThrow({ where: { orderId: id, menuItemId: w.items.xizmat } });
    const removed = await w.admin.call('POST', `/api/orders/${id}/lines/${line.id}/cancel`, {});
    // Osh 45 000 with Xizmat haqi 15 000 gone: the old total no longer fits, the food alone does.
    const whole = await w.admin.call('POST', `/api/orders/${id}/confirm`, { payments: [{ method: 'CASH', amount: 60000 }] });
    const confirmed = await w.admin.post(`/api/orders/${id}/confirm`, { payments: [{ method: 'CASH', amount: 45000 }] });
    const order = await env.prisma.order.findUniqueOrThrow({ where: { id } });
    expect({
      removed: removed.status,
      whole: whole.body.error.code,
      status: confirmed.status,
      total: n(order.totalSnapshot),
      xizmat: n(order.serviceChargeSnapshot),
    }).toEqual({ removed: 200, whole: 'PAYMENT_MISMATCH', status: 'CLOSED', total: 45000, xizmat: 0 });
  });

  it('[D8] line changes on a sent bill record who, which dish and how much; a draft records none', async () => {
    const LINE_ACTIONS = ['ORDER_LINE_ADDED', 'ORDER_LINE_CHANGED', 'ORDER_LINE_REMOVED'] as any;
    const adminId = (await env.prisma.user.findFirstOrThrow({ where: { username: 'admin' } })).id;
    const id = await openOrder(w.w1, w.nextTable(), [[w.items.osh, 1], [w.items.xizmat, 3]]);
    const draftRows = await env.prisma.auditLog.count({ where: { entityId: id, action: { in: LINE_ACTIONS } } });
    await sendOrder(w.w1, id);
    const osh = await env.prisma.orderLine.findFirstOrThrow({ where: { orderId: id, menuItemId: w.items.osh } });
    const xizmat = await env.prisma.orderLine.findFirstOrThrow({ where: { orderId: id, menuItemId: w.items.xizmat } });
    await w.admin.patch(`/api/orders/${id}/lines/${osh.id}/quantity`, { quantity: 2 });
    await w.admin.post(`/api/orders/${id}/lines/${xizmat.id}/cancel`, {});
    await w.admin.post(`/api/orders/${id}/items`, { menuItemId: w.items.somsa, quantity: 2 });
    const rows = await env.prisma.auditLog.findMany({ where: { entityId: id, action: { in: LINE_ACTIONS } } });
    const seen = rows
      .map((r) => {
        const m = r.metadata as any;
        return { action: r.action, who: r.userId, itemName: m.itemName, quantityBefore: m.quantityBefore, quantityAfter: m.quantityAfter, amountChange: m.amountChange };
      })
      .sort((a, b) => a.action.localeCompare(b.action));
    expect({ draftRows, seen }).toEqual({
      draftRows: 0,
      seen: [
        { action: 'ORDER_LINE_ADDED', who: adminId, itemName: 'Somsa', quantityBefore: 0, quantityAfter: 2, amountChange: 16000 },
        { action: 'ORDER_LINE_CHANGED', who: adminId, itemName: 'Osh', quantityBefore: 1, quantityAfter: 2, amountChange: 45000 },
        { action: 'ORDER_LINE_REMOVED', who: adminId, itemName: 'Xizmat haqi', quantityBefore: 3, quantityAfter: 0, amountChange: -15000 },
      ],
    });
  });

  const LINE_ROWS = ['ORDER_LINE_ADDED', 'ORDER_LINE_CHANGED', 'ORDER_LINE_REMOVED'] as any;
  const lineRows = async (id: string) =>
    (await env.prisma.auditLog.findMany({ where: { entityId: id, action: { in: LINE_ROWS } } })).map((r) => {
      const m = r.metadata as any;
      return { action: r.action, itemName: m.itemName, quantityBefore: m.quantityBefore, quantityAfter: m.quantityAfter, amountChange: m.amountChange };
    });

  it('[D8] a repeat add that merges into a line on a sent bill writes one row: before > 0, after = the sum, so\'m change = added x price', async () => {
    const id = await openOrder(w.w1, w.nextTable(), [[w.items.osh, 1]]);
    await sendOrder(w.w1, id);
    await w.admin.post(`/api/orders/${id}/items`, { menuItemId: w.items.osh, quantity: 2 });
    const lines = await env.prisma.orderLine.findMany({ where: { orderId: id, menuItemId: w.items.osh, isCanceled: false } });
    expect({ liveLines: lines.length, quantity: lines[0]?.quantity, rows: await lineRows(id) }).toEqual({
      liveLines: 1,
      quantity: 3,
      rows: [{ action: 'ORDER_LINE_ADDED', itemName: 'Osh', quantityBefore: 1, quantityAfter: 3, amountChange: 90000 }],
    });
  });

  // A set has no price of its own (lib/combo-price.ts: each dish at its current price x quantity), so the row's
  // amount IS the sum of the components; this test cannot and does not tell the two apart.
  it('[D8] a set added to a sent bill writes ONE row for the set, at the sum of its dishes\' prices', async () => {
    const combo = await w.admin.post('/api/menu/combos', {
      name: 'Osh + Choy (audit)',
      components: [{ menuItemId: w.items.osh, quantity: 1 }, { menuItemId: w.items.choy, quantity: 1 }],
    });
    const id = await openOrder(w.w1, w.nextTable(), [[w.items.somsa, 1]]);
    await sendOrder(w.w1, id);
    const before = await lineRows(id);
    const r = await w.admin.call('POST', `/api/orders/${id}/combos`, { comboId: combo.id });
    expect(r.status).toBe(201);
    expect({ before, rows: await lineRows(id) }).toEqual({
      before: [],
      rows: [{ action: 'ORDER_LINE_ADDED', itemName: 'Osh + Choy (audit)', quantityBefore: 0, quantityAfter: 1, amountChange: 50000 }],
    });
  });

  it('[D8] a quantity change and a cancel on a DRAFT write no rows', async () => {
    const id = await openOrder(w.w1, w.nextTable(), [[w.items.osh, 1], [w.items.somsa, 2]]);
    const osh = await env.prisma.orderLine.findFirstOrThrow({ where: { orderId: id, menuItemId: w.items.osh } });
    const somsa = await env.prisma.orderLine.findFirstOrThrow({ where: { orderId: id, menuItemId: w.items.somsa } });
    const changed = await w.w1.call('PATCH', `/api/orders/${id}/lines/${osh.id}/quantity`, { quantity: 3 });
    const canceled = await w.w1.call('POST', `/api/orders/${id}/lines/${somsa.id}/cancel`, {});
    const status = (await env.prisma.order.findUniqueOrThrow({ where: { id } })).status;
    expect({ changed: changed.status, canceled: canceled.status, status, rows: await lineRows(id) }).toEqual({ changed: 200, canceled: 200, status: 'DRAFT', rows: [] });
  });

  it('control: Xodimlar maoshi adds up each waiter\'s Xizmat haqi', async () => {
    await sale(w, w.w1, [[w.items.osh, 1], [w.items.xizmat, 2]], { payments: [{ method: 'CASH', amount: 55000 }] });
    await sale(w, w.w2, [[w.items.osh, 1], [w.items.xizmat, 4]], { payments: [{ method: 'CARD', amount: 65000 }] });
    const day = env.svc.time.tradingDayOf();
    const m = await w.admin.get(`/api/finance/service-charge?from=${day}&to=${day}`);
    const byName = Object.fromEntries(m.waiters.map((r: any) => [r.waiterName, n(r.total)]));
    // Aziz: 10 000 here + 15 000 from the [issue 24] bill above, which now closes with its Xizmat haqi.
    expect(byName).toEqual({ Aziz: 25000, Bekzod: 20000 });
  });

  it('[issue 6] a payout of Xizmat haqi to a waiter can be recorded', async () => {
    const r = await w.admin.call('POST', '/api/finance/waiter-payouts', { waiterId: w.waiterIds.w1, amount: 10000 });
    expect(r.status, 'no route exists for paying a waiter out of the till').toBeLessThan(300);
  });
});

describe('Who sees profit (D18, D22)', () => {
  it('[D22] ADMIN opens the whole Hisobot: kunlik, oylik and umumiy', async () => {
    const day = env.svc.time.tradingDayOf();
    const paths = [`/api/reports/daily?date=${day}`, `/api/reports/monthly?month=${day.slice(0, 7)}`, `/api/reports/summary?from=${day}&to=${day}`];
    const statuses = await Promise.all(paths.map(async (p) => (await w.admin.call('GET', p)).status));
    expect(statuses).toEqual([200, 200, 200]);
  });

  it('control: a waiter opens neither Hisobot nor Kunlik moliya', async () => {
    const day = env.svc.time.tradingDayOf();
    const statuses = [
      (await w.w1.call('GET', `/api/reports/daily?date=${day}`)).status,
      (await w.w1.call('GET', `/api/finance/daily?date=${day}`)).status,
    ];
    expect(statuses).toEqual([403, 403]);
  });

  it('[D18] ADMIN receives the same Foyda the owner sees, and its terms', async () => {
    await sale(w, w.w1, [[w.items.osh, 2]], { payments: [{ method: 'CASH', amount: 90000 }] });
    const day = env.svc.time.tradingDayOf();
    const admin = await w.admin.get(`/api/finance/daily?date=${day}`);
    const owner = await w.owner.get(`/api/reports/daily?date=${day}`);
    const foyda = n(owner.ledger.money.foyda);
    expect({
      admin: n(admin.ledger.money.foyda),
      owner: foyda,
      // the new word is still the core figure: Foyda is the profit the admin's own P&L shows
      adminProfit: n(admin.pnl.profit),
      terms: n(admin.ledger.money.sotuv) - n(admin.ledger.money.tanNarx) - n(admin.ledger.money.xarajat),
      dishes: admin.mealSales.length > 0 && admin.mealSales.every((r: any) => r.profit !== undefined),
    }).toEqual({ admin: foyda, owner: foyda, adminProfit: foyda, terms: foyda, dishes: true });
  });
});

describe('PIN login (what pushes waiters onto each other\'s accounts)', () => {
  it('[misuse] five mistyped PINs on one phone do not lock the other waiters out', async () => {
    const attempts: number[] = [];
    for (let i = 0; i < 5; i += 1) attempts.push((await Api.rawLoginPin(env.base, '8642')).status);
    const other = await loginPinFrom('127.0.0.2', '4926'); // Bekzod's correct PIN, on his own phone
    expect(
      other.status,
      `five wrong PINs answered ${attempts.join(', ')}; then Bekzod's correct PIN from another phone answered ${other.status} ${JSON.stringify(other.body?.error ?? '')}`,
    ).toBe(200);
  });

  it('[PRD 14 G5] a waiter\'s own lock stops only that waiter, not a colleague with the right PIN', async () => {
    // Aziz is first in the waiter list; the old login ran his lock before it compared anyone's PIN.
    const phone = '127.0.0.4';
    await env.prisma.user.update({ where: { id: w.waiterIds.w1 }, data: { lockedUntil: new Date(Date.now() + 10 * 60 * 1000) } });
    try {
      const colleague = await loginPinFrom(phone, '4926'); // Bekzod's correct PIN, Bekzod is not locked
      const locked = await loginPinFrom(phone, '5738'); // Aziz's correct PIN, Aziz is locked
      expect({ colleague: colleague.status, locked: locked.status }).toEqual({ colleague: 200, locked: 423 });
    } finally {
      await env.prisma.user.update({ where: { id: w.waiterIds.w1 }, data: { lockedUntil: null } });
    }
  });

  it('[PRD 14 G5] thirty wrong PINs at once from one phone are judged at most five times, and the phone ends locked', async () => {
    // A phone runs one PIN attempt at a time. Without that, parallel guesses all
    // pass the lock check before the first miss is counted, and more than five
    // are judged. The route lets one address send 30 a minute, so this is all of them.
    const phone = '127.0.0.5';
    const { userRepo } = await import('../src/main/server/repositories/user.repo');
    const { pinLockout } = await import('../src/main/server/lib/pin-lockout');
    const judged = vi.spyOn(userRepo, 'findActiveByPin');
    let answers: number[];
    let evaluated: number;
    try {
      answers = (await Promise.all(Array.from({ length: 30 }, () => loginPinFrom(phone, '8642')))).map((r) => r.status);
      evaluated = judged.mock.calls.length;
    } finally {
      judged.mockRestore();
    }
    // Read the lock itself: a 31st request from this address would meet the route's rate limit, not the lock.
    const locked = pinLockout.lockedUntil(phone, Date.now()) !== null;
    const tally = answers.reduce<Record<number, number>>((t, status) => ({ ...t, [status]: (t[status] ?? 0) + 1 }), {});
    expect(
      { atMostFiveJudged: evaluated <= 5, locked },
      `${evaluated} of 30 guesses judged; answers ${JSON.stringify(tally)}; the phone ${locked ? 'is' : 'is not'} locked`,
    ).toEqual({ atMostFiveJudged: true, locked: true });
  });

  it('[PRD 14 G5] the phone that mistyped five times waits five minutes, even with a correct PIN', async () => {
    // Its own five misses, from an address no other test uses. It moves the clock, so it stays the last test in the file.
    const phone = '127.0.0.3';
    const misses: number[] = [];
    for (let i = 0; i < 5; i += 1) misses.push((await loginPinFrom(phone, '8642')).status);
    const locked = await loginPinFrom(phone, '5738'); // Aziz's correct PIN, same phone
    setClock(new Date(Date.now() + 5 * 60 * 1000 + 1000));
    const later = await loginPinFrom(phone, '5738');
    expect({ misses, locked: locked.status, later: later.status }).toEqual({ misses: [401, 401, 401, 401, 423], locked: 423, later: 200 });
  });
});
