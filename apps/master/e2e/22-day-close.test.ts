/* eslint-disable @typescript-eslint/no-explicit-any */
// Closing the day with a cash count (money rules D12, §3.3), end to end.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { at, boot, buildWorld, capturePrints, n, openOrder, sale, setClock, type Env, type World } from './harness';

const printer = capturePrints();
let env: Env;
let w: World;
const D1 = '2026-09-28';
const D2 = '2026-09-29';
const D3 = '2026-09-30';
const D4 = '2026-10-01';
const D5 = '2026-10-02';

const preview = () => w.admin.get('/api/day-close/current');
const close = (body: Record<string, unknown>) => w.admin.call('POST', '/api/day-close', body);
const closeOf = async (day: string) => (await w.admin.get(`/api/day-close/day/${day}`)).close;
const figs = (c: any) => ({
  opening: n(c.opening), cashIn: n(c.cashIn), cashOut: n(c.cashOut), expected: n(c.expected),
  counted: n(c.counted), diff: n(c.diff), carryOver: n(c.carryOver), handedOver: n(c.handedOver),
});

beforeAll(async () => {
  setClock(at(`${D1}T09:00`));
  env = await boot('day-close');
  w = await buildWorld(env.base);
  // P6's migration starts Qoldiq at the first of the month it ran in (real time), which is after
  // these days; Task 5 reads Qoldiq from D1 on, as P6's own 20-waiter-pay test does.
  await env.prisma.setting.upsert({ where: { key: 'waiter_pay_since' }, update: { value: '2026-09-01' }, create: { key: 'waiter_pay_since', value: '2026-09-01' } });
  await env.svc.settings.loadAll();
  // D1: cash 110 000 (Osh 2 + Choy 2 + Xizmat 2), card 50 000, Gaz 40 000 naqd.
  // P7: a discount needs discountReason, or confirm answers 400.
  setClock(at(`${D1}T10:00`));
  await sale(w, w.w1, [[w.items.osh, 2], [w.items.choy, 2], [w.items.xizmat, 2]], { payments: [{ method: 'CASH', amount: 110000 }] });
  setClock(at(`${D1}T11:00`));
  await sale(w, w.w2, [[w.items.somsa, 5], [w.items.non, 2], [w.items.xizmat, 2]], { discountAmount: 6000, discountReason: 'Doimiy mijoz', payments: [{ method: 'CARD', amount: 50000 }] });
  setClock(at(`${D1}T14:00`));
  await w.admin.post('/api/expenses', { amount: 40000, reason: 'Gaz', paymentMethod: 'CASH', occurredAt: at(`${D1}T14:00`).toISOString() });
  setClock(at(`${D1}T23:00`));
  await w.relogin();
});
afterAll(async () => {
  printer.restore();
  await env?.close();
});

describe('Closing the first day', () => {
  it('[D12] the first close asks for Ertalab kassada, and Kassa is naqd only', async () => {
    const p = await preview();
    expect({ day: p.day, firstClose: p.firstClose, opening: p.opening, cashIn: n(p.cashIn), cashOut: n(p.cashOut), movement: n(p.movement) })
      .toEqual({ day: D1, firstClose: true, opening: null, cashIn: 110000, cashOut: 40000, movement: 70000 });
  });

  it('[D12] Ertaga qoladi above Sanaldi, a missing Ertalab kassada and a stale Kutilgan are refused', async () => {
    const tooMuch = await close({ opening: 200000, counted: 250000, carryOver: 260000, expectedSeen: 270000 });
    const noOpening = await close({ counted: 250000, carryOver: 100000, expectedSeen: 270000 });
    const stale = await close({ opening: 200000, counted: 250000, carryOver: 100000, expectedSeen: 999 });
    expect([tooMuch.status, noOpening.status, stale.status, stale.body.error.code, n(stale.body.error.details.expected)])
      .toEqual([400, 400, 409, 'DAY_CLOSE_STALE', 270000]);
    expect(await env.prisma.dayClose.count()).toBe(0);
  });

  it('[D12] a negative, fractional or non-numeric Sanaldi or Ertaga qoladi is refused before anything is read', async () => {
    const bodies = [
      { opening: 200000, counted: -250000, carryOver: 0, expectedSeen: 270000 },
      { opening: 200000, counted: 250000, carryOver: -1, expectedSeen: 270000 },
      { opening: 200000, counted: 250000.5, carryOver: 0, expectedSeen: 270000 },
      { opening: -5, counted: 250000, carryOver: 0, expectedSeen: 270000 },
      { opening: 200000, counted: '1e5', carryOver: 0, expectedSeen: 270000 },
      { opening: 200000, counted: 250000, carryOver: 0, expectedSeen: 270000.5 },
    ];
    const got = [];
    for (const b of bodies) {
      const r = await close(b);
      got.push([r.status, r.body.error.code]);
    }
    expect(got).toEqual(bodies.map(() => [400, 'VALIDATION']));
    expect(await env.prisma.dayClose.count()).toBe(0);
  });

  it('[D12] closing saves Kutilgan, Sanaldi, Farq, Ertaga qoladi and Egasiga berildi, with who and when', async () => {
    const before = await env.svc.reports.dailyLedger(D1);
    setClock(at(`${D1}T23:10`));
    const r = await close({ opening: 200000, counted: 250000, carryOver: 100000, expectedSeen: 270000 });
    expect(r.status).toBe(201);
    expect(figs(r.body.close)).toEqual({
      opening: 200000, cashIn: 110000, cashOut: 40000, expected: 270000,
      counted: 250000, diff: -20000, carryOver: 100000, handedOver: 150000,
    });
    expect({ day: r.body.close.day, by: r.body.close.closedBy.fullName, at: r.body.close.closedAt })
      .toEqual({ day: D1, by: 'Admin', at: at(`${D1}T23:10`).toISOString() });
    // What the screen showed is stored, and a close nobody corrected says so; no report is sent yet (Task 9).
    expect({ expectedAtClose: n(r.body.close.expectedAtClose), corrected: r.body.close.corrected, report: r.body.report })
      .toEqual({ expectedAtClose: 270000, corrected: false, report: 'OFF' }); // this harness has the owner's report switched off; 09-nightly-report covers SENT / BOT_OFF / FAILED
    const audit = await env.prisma.auditLog.findFirstOrThrow({ where: { action: 'DAY_CLOSED' } });
    expect(audit.metadata).toMatchObject({ day: D1, expected: 270000, counted: 250000, diff: -20000, handedOver: 150000 });
    // The handover to the owner is not Chiqim: the day's ledger is the same after the close.
    expect(await env.svc.reports.dailyLedger(D1)).toEqual(before);
  });

  it('[D12] a trading day closes once', async () => {
    const again = await close({ counted: 250000, carryOver: 100000, expectedSeen: 250000 });
    expect([again.status, again.body.error.code]).toEqual([409, 'DAY_ALREADY_CLOSED']);
  });

  it('[D12] a bill paid in cash after the count belongs to the next close', async () => {
    setClock(at(`${D1}T23:30`));
    await sale(w, w.w2, [[w.items.osh, 1], [w.items.xizmat, 1]], { payments: [{ method: 'CASH', amount: 50000 }] });
    expect(figs(await closeOf(D1))).toMatchObject({ expected: 270000, diff: -20000 });
  });

  it('[D12] waiters cannot reach the close', async () => {
    const r = await w.w1.call('GET', '/api/day-close/current');
    expect(r.status).toBe(403);
  });
});

describe('The next day', () => {
  beforeAll(async () => {
    setClock(at(`${D2}T12:00`));
    await w.relogin();
    await sale(w, w.w1, [[w.items.somsa, 2], [w.items.xizmat, 2]], { payments: [{ method: 'CASH', amount: 26000 }] });
  });

  it("[D12] the next close opens with the stored Ertaga qoladi, and its window starts at the last count", async () => {
    setClock(at(`${D2}T20:00`));
    await w.relogin();
    const p = await preview();
    // 50 000 from the 23:30 bill of D1 + 26 000 today.
    expect({ day: p.day, firstClose: p.firstClose, opening: n(p.opening), cashIn: n(p.cashIn), cashOut: n(p.cashOut), expected: n(p.expected), windowStart: p.windowStart })
      .toEqual({ day: D2, firstClose: false, opening: 100000, cashIn: 76000, cashOut: 0, expected: 176000, windowStart: at(`${D1}T23:10`).toISOString() });
  });

  // Earned so far: Aziz 10 000 (D1) + 10 000 (D2) = 20 000; Bekzod 10 000 (D1) + 5 000 (the 23:30
  // bill) = 15 000.
  it('[D12] the close names each waiter\'s unpaid Qoldiq', async () => {
    const p = await preview();
    const rows = p.unpaidWaiters.map((r: any) => [r.waiterName, n(r.owed)]);
    expect({ rows, total: n(p.unpaidTotal) }).toEqual({ rows: [['Aziz', 20000], ['Bekzod', 15000]], total: 35000 });
  });

  it('[D12] a payout entered before closing is naqd Chiqim and leaves the unpaid list', async () => {
    setClock(at(`${D2}T21:00`));
    await w.relogin();
    await w.admin.post('/api/finance/waiter-payouts', { waiterId: w.waiterIds.w1, amount: 20000 });
    // The test clock stands still, and a window ends just before its moment: look a minute later.
    setClock(at(`${D2}T21:01`));
    const p = await preview();
    expect({ cashOut: n(p.cashOut), expected: n(p.expected), unpaid: p.unpaidWaiters.map((r: any) => r.waiterName), total: n(p.unpaidTotal) })
      .toEqual({ cashOut: 20000, expected: 156000, unpaid: ['Bekzod'], total: 15000 });
  });

  it('[D12] a forgotten expense entered before closing lowers Kutilgan to what the drawer holds', async () => {
    // Counted 151 000 against 156 000 would be Farq −5 000; the ice bought at 18:00 was never entered.
    setClock(at(`${D2}T22:05`));
    await w.relogin();
    await w.admin.post('/api/expenses', { amount: 5000, reason: 'Muz', paymentMethod: 'CASH', occurredAt: at(`${D2}T22:05`).toISOString() });
    setClock(at(`${D2}T22:06`));
    expect(n((await preview()).expected)).toBe(151000);
  });

  it('[D12] the close shows orders still open; they belong to the next close', async () => {
    const id = await openOrder(w.w2, w.nextTable(), [[w.items.choy, 1]]);
    expect((await preview()).openOrders).toBe(1);
    await w.admin.call('POST', `/api/orders/${id}/cancel`, { reason: 'Test' });
  });

  it('[D12] two closes at the same moment: exactly one is saved', async () => {
    setClock(at(`${D2}T22:30`));
    await w.relogin();
    const body = { counted: 151000, carryOver: 51000, expectedSeen: 151000 };
    const [a, b] = await Promise.all([close(body), close(body)]);
    expect([a.status, b.status].sort()).toEqual([201, 409]);
    const saved = await closeOf(D2);
    expect(figs(saved)).toEqual({
      opening: 100000, cashIn: 76000, cashOut: 25000, expected: 151000,
      counted: 151000, diff: 0, carryOver: 51000, handedOver: 100000,
    });
    expect(n(saved.unpaidServiceAtClose)).toBe(15000);
  });
});

// Before the D3 close below: a correction of the latest close needs D2 to be the latest.
describe('Corrections', () => {
  it('[D13] a correction to a closed day recomputes its Kutilgan and Farq; the next day\'s Ertalab kassada stays', async () => {
    setClock(at(`${D3}T10:00`));
    await w.relogin();
    const spy = vi.spyOn(env.svc.telegram, 'sendMessage').mockResolvedValue('SENT');
    // The 20 000 that left the drawer on D1 and was never entered (P4's explicit correction).
    const r = await w.admin.call('POST', '/api/expenses', {
      amount: 20000, reason: 'Qassob', paymentMethod: 'CASH', occurredAt: at(`${D1}T12:00`).toISOString(), correction: true,
    });
    expect(r.status).toBeLessThan(300);
    const d1 = await closeOf(D1);
    const d2 = await closeOf(D2);
    expect({ d1: figs(d1), corrected: d1.corrected, d2opening: n(d2.opening), d2expected: n(d2.expected) }).toEqual({
      d1: { opening: 200000, cashIn: 110000, cashOut: 60000, expected: 250000, counted: 250000, diff: 0, carryOver: 100000, handedOver: 150000 },
      corrected: true, d2opening: 100000, d2expected: 151000,
    });
    // P4's one correction message carries the count, through formatDayCorrection.
    const msgs = spy.mock.calls.map((c) => String(c[0]));
    spy.mockRestore();
    expect(msgs).toHaveLength(1);
    expect(msgs[0]).toContain("Kutilgan: 270 000 → 250 000 so'm");
    expect(msgs[0]).toContain("Farq: -20 000 → 0 so'm");
  });

  it('[D13] a correction is booked at the moment given, inside the window of the count that covers it', async () => {
    const row = await env.prisma.expense.findFirstOrThrow({ where: { reason: 'Qassob' } });
    const c = await env.prisma.dayClose.findUniqueOrThrow({ where: { day: D1 } });
    expect(row.occurredAt.getTime()).toBeLessThan(c.closedAt.getTime());
    expect(row.occurredAt.getTime()).toBeGreaterThanOrEqual(c.windowStart.getTime());
    // The stamp is the moment given (D1 12:00), which D1's count covers: it is not moved (K2).
    expect(row.occurredAt.toISOString()).toBe(at(`${D1}T12:00`).toISOString());
  });

  it('[D12] the latest close can be corrected; an older one cannot', async () => {
    setClock(at(`${D3}T10:30`));
    const d1 = await closeOf(D1);
    const d2 = await closeOf(D2);
    const spy = vi.spyOn(env.svc.telegram, 'sendMessage').mockResolvedValue('SENT');
    const old = await w.admin.call('PATCH', `/api/day-close/${d1.id}`, { counted: 260000, carryOver: 100000 });
    const r = await w.admin.call('PATCH', `/api/day-close/${d2.id}`, { counted: 150000, carryOver: 50000 });
    const msgs = spy.mock.calls.map((c) => String(c[0]));
    spy.mockRestore();
    expect([old.status, old.body.error?.code, r.status]).toEqual([409, 'DAY_CLOSE_NOT_LATEST', 200]);
    expect(figs(r.body.close)).toMatchObject({ counted: 150000, diff: -1000, carryOver: 50000, handedOver: 100000 });
    const audit = await env.prisma.auditLog.findFirstOrThrow({ where: { action: 'DAY_CLOSE_CORRECTED' } });
    expect(audit.metadata).toMatchObject({ before: { counted: 151000, carryOver: 51000 }, after: { counted: 150000, carryOver: 50000 } });
    expect(msgs.some((m) => m.includes('Kun yopilishi tuzatildi') && m.includes("Sanaldi: <b>151 000</b> → <b>150 000</b> so'm"))).toBe(true);
  });
});

// Two admins press Yopish at the same moment (D1 and D2 are closed above, so this is the third
// close). The interleaving is forced: the first close
// reads the latest close (outside any transaction) and waits there while the second runs to
// the end; then the first goes on with what it read.
describe('Two closes at once', () => {
  it('[D12] one is saved and the other is refused with DAY_ALREADY_CLOSED', async () => {
    setClock(at(`${D3}T20:00`));
    await w.relogin();
    const p = await preview();
    const body = { counted: n(p.expected), carryOver: 0, expectedSeen: n(p.expected) };
    const before = await env.prisma.dayClose.count();

    const { dayCloseRepo } = await import('../src/main/server/repositories/dayClose.repo');
    const original = dayCloseRepo.latest.bind(dayCloseRepo);
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    let reached!: () => void;
    const atGate = new Promise<void>((resolve) => { reached = resolve; });
    let held = false;
    const spy = vi.spyOn(dayCloseRepo, 'latest').mockImplementation(async (tx?: any) => {
      const row = await original(tx);
      if (!held && !tx) { held = true; reached(); await gate; }
      return row;
    });
    let first;
    let second;
    try {
      const firstCall = close(body);
      await atGate;
      second = await close(body);
      release();
      first = await firstCall;
    } finally {
      spy.mockRestore();
    }
    expect({
      first: first.status, firstCode: first.body?.error?.code,
      second: second.status, day: second.body?.close?.day,
      saved: (await env.prisma.dayClose.count()) - before,
      audits: await env.prisma.auditLog.count({ where: { action: 'DAY_CLOSED' } }),
    }).toEqual({ first: 409, firstCode: 'DAY_ALREADY_CLOSED', second: 201, day: D3, saved: 1, audits: 3 });
  });
});

// Money whose moment lies inside a window a close has already counted changes that count, so it
// is a correction (D13), not an ordinary entry, even on today's trading day; and money stamped by
// the server is stamped inside its own transaction, so it can never land behind a close that
// committed first.
describe('Money inside a counted window', () => {
  let suvId: string;
  const corrections = (day: string) => env.prisma.auditLog.count({ where: { action: 'DAY_CORRECTED', entityId: day } });

  beforeAll(async () => {
    // D4: cash 50 000 (Osh + Xizmat), Suv 10 000 naqd at 14:00, counted at 23:10:
    // Kutilgan 0 (D3 left nothing) + 50 000 − 10 000 = 40 000, counted 40 000, Farq 0.
    setClock(at(`${D4}T12:00`));
    await w.relogin();
    await sale(w, w.w1, [[w.items.osh, 1], [w.items.xizmat, 1]], { payments: [{ method: 'CASH', amount: 50000 }] });
    setClock(at(`${D4}T14:00`));
    suvId = (await w.admin.post('/api/expenses', { amount: 10000, reason: 'Suv', paymentMethod: 'CASH' })).id;
    setClock(at(`${D4}T23:10`));
    await w.relogin();
    const r = await close({ counted: 40000, carryOver: 0, expectedSeen: 40000 });
    expect(r.status).toBe(201);
  });

  it('[D13] undoing after the count an expense the count saw needs the correction flag', async () => {
    setClock(at(`${D4}T23:30`));
    const r = await w.admin.call('POST', `/api/expenses/${suvId}/reverse`, { note: 'Xato kiritildi' });
    const c = await closeOf(D4);
    expect({ status: r.status, code: r.body.error?.code, expected: n(c.expected), corrected: c.corrected, audits: await corrections(D4) })
      .toEqual({ status: 409, code: 'PAST_DAY_NEEDS_CORRECTION', expected: 40000, corrected: false, audits: 0 });
  });

  it('[D13] with the flag the undo is a correction: the close\'s Kutilgan and Farq move by the amount', async () => {
    const before = await env.svc.reports.dailyLedger(D4);
    const r = await w.admin.call('POST', `/api/expenses/${suvId}/reverse`, { note: 'Xato kiritildi', correction: true });
    expect(r.status).toBe(200);
    const c = await closeOf(D4);
    const after = await env.svc.reports.dailyLedger(D4);
    // Kutilgan 40 000 + 10 000 = 50 000; counted 40 000 → Farq −10 000.
    expect({
      expected: n(c.expected), diff: n(c.diff), expectedAtClose: n(c.expectedAtClose), corrected: c.corrected,
      audits: await corrections(D4), chiqim: [n(before.money.chiqim.naqd), n(after.money.chiqim.naqd)],
    }).toEqual({ expected: 50000, diff: -10000, expectedAtClose: 40000, corrected: true, audits: 1, chiqim: [10000, 0] });
  });

  it('[D13] an expense dated before today\'s count needs the flag; one stamped now belongs to the next window', async () => {
    setClock(at(`${D4}T23:35`));
    const back = await w.admin.call('POST', '/api/expenses', { amount: 3000, reason: 'Non puli', paymentMethod: 'CASH', occurredAt: at(`${D4}T14:00`).toISOString() });
    const now = await w.admin.call('POST', '/api/expenses', { amount: 2000, reason: 'Choy puli', paymentMethod: 'CASH' });
    setClock(at(`${D4}T23:36`));
    const c = await closeOf(D4);
    const p = await preview();
    expect({ back: [back.status, back.body.error?.code], now: now.status, expected: n(c.expected), next: [p.windowStart, n(p.cashOut)] })
      .toEqual({ back: [409, 'PAST_DAY_NEEDS_CORRECTION'], now: 201, expected: 50000, next: [at(`${D4}T23:10`).toISOString(), 2000] });
  });

  // A repayment whose request starts before the count and commits after it. It is held after the
  // request arrived (controller done) and before its transaction; the close runs to the end.
  it('[D12] a repayment that commits after a close is in the next window, never half in the counted one', async () => {
    setClock(at(`${D5}T12:00`));
    await w.relogin();
    await sale(w, w.w1, [[w.items.osh, 1], [w.items.xizmat, 1]], { payments: [{ method: 'CASH', amount: 50000 }] });
    await sale(w, w.w2, [[w.items.osh, 1]], { payments: [{ method: 'DEBT', amount: 45000 }], debt: { debtorName: 'Oraliq' } });
    const debt = await env.prisma.debt.findFirstOrThrow({ where: { debtorName: 'Oraliq' } });

    setClock(at(`${D5}T21:00`));
    await w.relogin();
    const { debtRepo } = await import('../src/main/server/repositories/debt.repo');
    const original = debtRepo.findById.bind(debtRepo);
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    let reached!: () => void;
    const atGate = new Promise<void>((resolve) => { reached = resolve; });
    let held = false;
    const spy = vi.spyOn(debtRepo, 'findById').mockImplementation(async (id: string, tx?: any) => {
      const row = await original(id, tx);
      if (!held && !tx) { held = true; reached(); await gate; }
      return row;
    });
    let repaid;
    let closed;
    try {
      const repayment = w.admin.call('POST', `/api/debts/${debt.id}/repayments`, { amount: 20000, method: 'CASH' });
      // Never hang: a repayment that answers without reaching the gate fails the test here.
      await Promise.race([atGate, repayment.then((r) => { throw new Error(`repayment answered ${r.status} before the gate`); })]);
      setClock(at(`${D5}T22:00`));
      // Kutilgan 0 + 50 000 − 2 000 (Choy puli) = 48 000; the repayment has not committed.
      closed = await close({ counted: 48000, carryOver: 0, expectedSeen: 48000 });
      release();
      repaid = await repayment;
    } finally {
      spy.mockRestore();
    }
    setClock(at(`${D5}T22:01`));
    const c = await closeOf(D5);
    const p = await preview();
    expect({
      closed: closed.status, repaid: repaid.status,
      stored: n(c.expectedAtClose), live: n(c.expected), corrected: c.corrected, next: n(p.cashIn),
    }).toEqual({ closed: 201, repaid: 201, stored: 48000, live: 48000, corrected: false, next: 20000 });
  });
});

// Two closes that read the same previous close: the first (04:59, the evening's trading day) waits
// outside its transaction while the second is saved. The second is made at 12:00, because a count
// between 05:00 and 12:00 with the evening not yet closed is the evening's own close (K1) and would
// simply be the same day. Different days, so the unique day cannot fire; previousCloseId is unique,
// and without the re-check inside the transaction the answer would be DAY_ALREADY_CLOSED, not
// DAY_CLOSE_STALE: only the re-check refuses the first, as stale.
describe('Closes on either side of 05:00', () => {
  it('[D12] the one that read a close since replaced is refused with DAY_CLOSE_STALE', async () => {
    setClock(at('2026-10-04T04:59'));
    await w.relogin();
    // Ertalab kassada 0 (D5 left nothing) + the 20 000 repayment booked at D5's count.
    const p = await preview();
    expect([p.day, n(p.expected)]).toEqual(['2026-10-03', 20000]);
    const body = { counted: 20000, carryOver: 0, expectedSeen: 20000 };
    const before = await env.prisma.dayClose.count();

    const { dayCloseRepo } = await import('../src/main/server/repositories/dayClose.repo');
    const original = dayCloseRepo.latest.bind(dayCloseRepo);
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    let reached!: () => void;
    const atGate = new Promise<void>((resolve) => { reached = resolve; });
    let held = false;
    const spy = vi.spyOn(dayCloseRepo, 'latest').mockImplementation(async (tx?: any) => {
      const row = await original(tx);
      if (!held && !tx) { held = true; reached(); await gate; }
      return row;
    });
    let first;
    let second;
    try {
      const firstCall = close(body);
      await Promise.race([atGate, firstCall.then((r) => { throw new Error(`first close answered ${r.status} before the gate`); })]);
      setClock(at('2026-10-04T12:00'));
      second = await close(body);
      release();
      first = await firstCall;
    } finally {
      spy.mockRestore();
    }
    expect({
      first: first.status, firstCode: first.body?.error?.code,
      second: second.status, day: second.body?.close?.day,
      saved: (await env.prisma.dayClose.count()) - before,
    }).toEqual({ first: 409, firstCode: 'DAY_CLOSE_STALE', second: 201, day: '2026-10-04', saved: 1 });
  });
});

// The till's clock set back after a close would put the next count before the last one, and its
// window would end before it starts. The close refuses and writes nothing.
describe('A clock that went backwards', () => {
  it('[D12] a close dated before the latest one is refused with DAY_CLOSE_CLOCK; the right time closes', async () => {
    setClock(at('2026-10-04T04:30'));
    await w.relogin();
    const before = await env.prisma.dayClose.count();
    const back = await close({ counted: 0, carryOver: 0, expectedSeen: 0 });
    expect({ status: back.status, code: back.body.error?.code, message: back.body.error?.message, saved: (await env.prisma.dayClose.count()) - before })
      .toEqual({
        status: 409, code: 'DAY_CLOSE_CLOCK', saved: 0,
        // K9: it says until when (the latest close is the 12:00 one above).
        message: "Kompyuter vaqti noto'g'ri: oxirgi yopilishdan oldingi vaqt ko'rsatilmoqda. Sana va vaqtni tekshiring. Oxirgi yopilish vaqti: 04.10 12:00. Kompyuter vaqti undan oldin.",
      });

    setClock(at('2026-10-05T20:00'));
    await w.relogin();
    const p = await preview();
    const r = await close({ counted: n(p.expected), carryOver: 0, expectedSeen: n(p.expected) });
    expect([r.status, r.body.close?.day]).toEqual([201, '2026-10-05']);
  });
});

// The repository's own behaviour: the window lookups, the unique day, the report stamp,
// and that every lookup can run inside a transaction (one SQLite connection).
describe('dayCloseRepo', () => {
  let adminId: string;
  let repo: typeof import('../src/main/server/repositories/dayClose.repo').dayCloseRepo;
  const T0 = at('2026-09-20T05:00'); // window start of the first close
  const T1 = at('2026-09-20T23:00'); // its closedAt, the second close's windowStart
  const T2 = at('2026-09-21T23:00');
  const row = (day: string, windowStart: Date, closedAt: Date, previousCloseId: string | null) => ({
    day, windowStart, closedAt, previousCloseId, opening: 0, cashInAtClose: 0, cashOutAtClose: 0,
    expectedAtClose: 0, counted: 0, carryOver: 0, unpaidServiceAtClose: 0, closedById: adminId,
  });

  beforeAll(async () => {
    repo = (await import('../src/main/server/repositories/dayClose.repo')).dayCloseRepo;
    adminId = (await env.prisma.user.findFirstOrThrow({ where: { role: 'ADMIN' } })).id;
    // The closes above form a chain, and RESTRICT refuses to delete a close another follows.
    await env.prisma.dayClose.updateMany({ data: { previousCloseId: null } });
    await env.prisma.dayClose.deleteMany();
  });
  // Later describes close real days on this database: leave no rows behind. RESTRICT
  // refuses to delete a close that another follows, so unlink the chain first.
  afterAll(async () => {
    await env.prisma.dayClose.updateMany({ data: { previousCloseId: null } });
    await env.prisma.dayClose.deleteMany();
  });

  it('latest is null on an empty table, and covering finds nothing', async () => {
    expect(await repo.latest()).toBeNull();
    expect(await repo.findCovering(T1)).toBeNull();
    expect(await repo.findByDay('2026-09-20')).toBeNull();
  });

  it('latest is the one with the newest closedAt, whatever the insert order', async () => {
    const second = await env.prisma.$transaction((tx) => repo.create(row('2026-09-21', T1, T2, null), tx));
    const first = await env.prisma.$transaction((tx) => repo.create(row('2026-09-20', T0, T1, null), tx));
    expect((await repo.latest())?.day).toBe('2026-09-21');
    expect(first.day).toBe('2026-09-20');
    // the chain is linked afterwards so the later tests can use it
    await env.prisma.dayClose.update({ where: { id: second.id }, data: { previousCloseId: first.id } });
  });

  it('findCovering: windowStart belongs to the close, one tick before closedAt too', async () => {
    expect((await repo.findCovering(T0))?.day).toBe('2026-09-20');
    expect((await repo.findCovering(new Date(T1.getTime() - 1)))?.day).toBe('2026-09-20');
  });

  it('findCovering: exactly closedAt belongs to the NEXT close (half-open window)', async () => {
    expect((await repo.findCovering(T1))?.day).toBe('2026-09-21');
    expect((await repo.findCovering(new Date(T2.getTime() - 1)))?.day).toBe('2026-09-21');
  });

  it('findCovering: before the first window and at or after the last closedAt there is none', async () => {
    expect(await repo.findCovering(new Date(T0.getTime() - 1))).toBeNull();
    expect(await repo.findCovering(T2)).toBeNull();
  });

  it('a second close for the same day is refused by the unique constraint', async () => {
    await expect(env.prisma.$transaction((tx) => repo.create(row('2026-09-21', T2, at('2026-09-22T01:00'), null), tx)))
      .rejects.toMatchObject({ code: 'P2002' });
    expect(await env.prisma.dayClose.count()).toBe(2);
  });

  it('a close that has a next one cannot be deleted (the chain is RESTRICT)', async () => {
    const first = await repo.findByDay('2026-09-20');
    await expect(env.prisma.dayClose.delete({ where: { id: first!.id } })).rejects.toBeTruthy();
    expect(await env.prisma.dayClose.count()).toBe(2);
  });

  it('findByDay, findCovering and markReportSent run inside a transaction and see its own writes', async () => {
    const seen = await env.prisma.$transaction(async (tx) => {
      const made = await repo.create(row('2026-09-22', T2, at('2026-09-22T23:00'), null), tx);
      return {
        byDay: (await repo.findByDay('2026-09-22', tx))?.id === made.id,
        covering: (await repo.findCovering(at('2026-09-22T12:00'), tx))?.id === made.id,
        stamped: await repo.markReportSent(made.id, at('2026-09-22T23:05'), tx),
        again: await repo.markReportSent(made.id, at('2026-09-22T23:06'), tx),
      };
    });
    expect(seen).toEqual({ byDay: true, covering: true, stamped: true, again: false });
  });

  it('markReportSent is true the first time and false the second, and keeps the first stamp', async () => {
    const first = await repo.findByDay('2026-09-20');
    const t = at('2026-09-21T00:10');
    expect(await repo.markReportSent(first!.id, t)).toBe(true);
    expect(await repo.markReportSent(first!.id, at('2026-09-21T00:20'))).toBe(false);
    expect((await repo.findByDay('2026-09-20'))?.reportSentAt?.toISOString()).toBe(t.toISOString());
  });

  it('a rolled-back transaction leaves no close behind', async () => {
    await expect(env.prisma.$transaction(async (tx) => {
      await repo.create(row('2026-09-23', T2, at('2026-09-23T23:00'), null), tx);
      expect((await repo.findByDay('2026-09-23', tx))?.day).toBe('2026-09-23');
      throw new Error('roll back');
    })).rejects.toThrow('roll back');
    expect(await repo.findByDay('2026-09-23')).toBeNull();
  });
});

// A night nobody counted (K1). The close table is empty again (the repository tests above cleared
// it), so E1's close is a first close. Money: every bill is Osh + Xizmat haqi, 50 000 naqd.
//   E1 20:00 bill 50 000 · E1 23:00 count (first): 100 000 + 50 000 = 150 000, Ertaga qoladi 100 000
//   E2 14:00 bill 50 000 · no count that night
//   E3 05:10 bill 50 000 (trading day E3, before the morning count)
//   E3 05:20 count = E2's close: window [E1 23:00, E3 05:20) = 100 000 + 50 000 + 50 000 = 200 000
//   E3 14:00 bill 50 000 · E3 15:00 Gaz 10 000 naqd
//   E3 22:00 count = E3's close: window [E3 05:20, E3 22:00) = 100 000 + 50 000 − 10 000 = 140 000
describe('A morning count after a night nobody counted', () => {
  const E1 = '2026-10-10';
  const E2 = '2026-10-11';
  const E3 = '2026-10-12';
  const bill = async (when: string) => {
    setClock(at(when));
    await w.relogin();
    await sale(w, w.w1, [[w.items.osh, 1], [w.items.xizmat, 1]], { payments: [{ method: 'CASH', amount: 50000 }] });
  };

  beforeAll(async () => {
    await bill(`${E1}T20:00`);
    setClock(at(`${E1}T23:00`));
    await w.relogin();
    expect((await close({ opening: 100000, counted: 150000, carryOver: 100000, expectedSeen: 150000 })).status).toBe(201);
    await bill(`${E2}T14:00`);
    await bill(`${E3}T05:10`);
  });

  it('[K1] the preview at 05:20 says the count closes the previous day', async () => {
    setClock(at(`${E3}T05:20`));
    await w.relogin();
    const p = await preview();
    expect({ day: p.day, closesDay: p.closesDay, alreadyClosed: p.alreadyClosed, windowStart: p.windowStart, expected: n(p.expected) })
      .toEqual({ day: E3, closesDay: E2, alreadyClosed: false, windowStart: at(`${E1}T23:00`).toISOString(), expected: 200000 });
  });

  it('[K1] the 05:20 count is saved as the close of the previous day', async () => {
    const r = await close({ counted: 200000, carryOver: 100000, expectedSeen: 200000 });
    expect([r.status, r.body.close?.day]).toEqual([201, E2]);
    expect(figs(r.body.close)).toEqual({
      opening: 100000, cashIn: 100000, cashOut: 0, expected: 200000, counted: 200000, diff: 0, carryOver: 100000, handedOver: 100000,
    });
  });

  it('[N1] a second count the same morning is refused: it would close today hours early and lock the evening count out', async () => {
    setClock(at(`${E3}T05:25`));
    await w.relogin();
    const p = await preview();
    expect({ day: p.day, closesDay: p.closesDay, alreadyClosed: p.alreadyClosed }).toEqual({ day: E3, closesDay: E3, alreadyClosed: true });
    const r = await close({ counted: 100000, carryOver: 100000, expectedSeen: 100000 });
    expect([r.status, r.body.error.code]).toEqual([409, 'DAY_CLOSE_TOO_EARLY']);
    expect(await env.prisma.dayClose.count({ where: { day: E3 } })).toBe(0);
  });

  it('[K1] the same evening the current day closes normally', async () => {
    await bill(`${E3}T14:00`);
    setClock(at(`${E3}T15:00`));
    await w.admin.post('/api/expenses', { amount: 10000, reason: 'Gaz kechki', paymentMethod: 'CASH' });
    setClock(at(`${E3}T22:00`));
    await w.relogin();
    const p = await preview();
    expect({ day: p.day, closesDay: p.closesDay, alreadyClosed: p.alreadyClosed, expected: n(p.expected) })
      .toEqual({ day: E3, closesDay: E3, alreadyClosed: false, expected: 140000 });
    const r = await close({ counted: 140000, carryOver: 100000, expectedSeen: 140000 });
    expect([r.status, r.body.close?.day]).toEqual([201, E3]);
  });

  it('[K1] the windows are contiguous and every so\'m is in exactly one of them', async () => {
    const rows = await env.prisma.dayClose.findMany({ orderBy: { closedAt: 'asc' } });
    expect(rows.map((r) => r.day)).toEqual([E1, E2, E3]);
    expect(rows[1]!.windowStart.toISOString()).toBe(rows[0]!.closedAt.toISOString());
    expect(rows[2]!.windowStart.toISOString()).toBe(rows[1]!.closedAt.toISOString());
    expect(rows[2]!.previousCloseId).toBe(rows[1]!.id);
    const c = await Promise.all([E1, E2, E3].map(closeOf));
    // 4 bills × 50 000 in: 50 000 + 100 000 + 50 000; the 10 000 Gaz out only in E3's window.
    expect(c.map((x) => [n(x.cashIn), n(x.cashOut)])).toEqual([[50000, 0], [100000, 0], [50000, 10000]]);
    // K7: only the first close ever has a typed Ertalab kassada that a correction may retype.
    expect(c.map((x) => x.firstClose)).toEqual([true, false, false]);
  });

  it('[K1] a morning count when the previous day IS closed is today\'s close, as before', async () => {
    setClock(at('2026-10-13T05:30'));
    await w.relogin();
    const p = await preview();
    expect({ day: p.day, closesDay: p.closesDay }).toEqual({ day: '2026-10-13', closesDay: '2026-10-13' });
  });
});

// A past-day correction lands in the count that held its money (K2). Continues from the describe
// above (E3 counted at 22:00, Ertaga qoladi 100 000).
//   E4 05:30 count (E3 is closed, so it is E4's own close): window [E3 22:00, E4 05:30), nothing
//     moved, Kutilgan 100 000, counted 100 000.
//   E4 14:00 bill 50 000 naqd; 50 000 naqd paid out and not entered.
//   E5 22:00 count: window [E4 05:30, E5 22:00), Kutilgan 100 000 + 50 000 = 150 000, counted 100 000,
//     Farq −50 000.
//   E6: the 50 000 is entered as a correction of E4; the form sends E4 12:00. That moment lies in E5's
//     window, so E5's Kutilgan drops to 100 000 (Farq 0) and E4's close does not move.
describe('A forgotten expense entered for a day counted in the morning', () => {
  const E4 = '2026-10-13';
  const E5 = '2026-10-14';
  let start: Record<string, ReturnType<typeof figs>>;
  let id: string;
  const both = async () => ({ e4: figs(await closeOf(E4)), e5: figs(await closeOf(E5)) });

  beforeAll(async () => {
    setClock(at(`${E4}T05:30`));
    await w.relogin();
    const morning = await close({ counted: 100000, carryOver: 100000, expectedSeen: 100000 });
    expect([morning.status, morning.body.close?.day]).toEqual([201, E4]);
    setClock(at(`${E4}T14:00`));
    await w.relogin();
    await sale(w, w.w1, [[w.items.osh, 1], [w.items.xizmat, 1]], { payments: [{ method: 'CASH', amount: 50000 }] });
    setClock(at(`${E5}T22:00`));
    await w.relogin();
    const evening = await close({ counted: 100000, carryOver: 100000, expectedSeen: 150000 });
    expect([evening.status, evening.body.close?.day]).toEqual([201, E5]);
    start = await both();
  });

  it('[K2] only the close whose window holds E4 12:00 moves, by 50 000, and the stamp is the one given', async () => {
    expect({ e4: [start.e4.expected, start.e4.diff], e5: [start.e5.expected, start.e5.diff] })
      .toEqual({ e4: [100000, 0], e5: [150000, -50000] });
    setClock(at('2026-10-15T10:00'));
    await w.relogin();
    const r = await w.admin.call('POST', '/api/expenses', {
      amount: 50000, reason: 'Unutilgan to\'lov', paymentMethod: 'CASH', occurredAt: at(`${E4}T12:00`).toISOString(), correction: true,
    });
    expect([r.status, r.body.tradingDay, r.body.isCorrection]).toEqual([201, E4, true]);
    id = r.body.id;
    const row = await env.prisma.expense.findUniqueOrThrow({ where: { id } });
    expect(row.occurredAt.toISOString()).toBe(at(`${E4}T12:00`).toISOString());
    const now = await both();
    expect(now.e4).toEqual(start.e4);
    expect({ cashOut: now.e5.cashOut, expected: now.e5.expected, diff: now.e5.diff }).toEqual({ cashOut: 50000, expected: 100000, diff: 0 });
  });

  it('[K2] undoing it returns every close to its starting figures', async () => {
    const r = await w.admin.call('POST', `/api/expenses/${id}/reverse`, { note: 'Xato', correction: true });
    expect(r.status).toBe(200);
    expect(await both()).toEqual(start);
  });
});

// K9: the till's clock ran 5 hours ahead while an expense was undone, then was set right. The undo
// row's createdAt (15:00) lies after every close made at the real time, and its moment (10:05, the
// original's) lies inside the open window. The ledger read already holds it: it must not make every
// close answer DAY_CLOSE_STALE until real time passes 15:00.
describe('A clock that ran ahead and was set right', () => {
  it('[K9] a row created under the wrong clock does not make every close stale', async () => {
    setClock(at('2026-10-15T10:05'));
    await w.relogin();
    const x = (await w.admin.post('/api/expenses', { amount: 1000, reason: 'Soat oldinda', paymentMethod: 'CASH' })).id;
    setClock(at('2026-10-15T15:05'));
    await w.relogin();
    expect((await w.admin.call('POST', `/api/expenses/${x}/reverse`, { note: 'Xato' })).status).toBe(200);

    setClock(at('2026-10-15T11:00'));
    await w.relogin();
    const p = await preview();
    const first = await close({ counted: n(p.expected), carryOver: 0, expectedSeen: n(p.expected) });
    expect([first.status, first.body.error?.code ?? null, first.body.close?.day]).toEqual([201, null, '2026-10-15']);
  });
});
