/* eslint-disable @typescript-eslint/no-explicit-any */
// Day close against writers and correctors that interleave with it. Each interleaving is FORCED:
// the close (or the first corrector) is held after it has read, the other request runs to its
// end, then the first goes on with what it read.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { at, boot, buildWorld, capturePrints, n, openOrder, sendOrder, setClock, type Env, type World } from './harness';

const printer = capturePrints();
let env: Env;
let w: World;
const D1 = '2026-09-28';
const D2 = '2026-09-29';

const close = (body: Record<string, unknown>) => w.admin.call('POST', '/api/day-close', body);
const closeOf = async (day: string) => (await w.admin.get(`/api/day-close/day/${day}`)).close;

/** Runs `during` while `hold()`'s first call is parked; resolves with both answers. */
async function interleave<T, U>(park: (hold: () => Promise<void>) => Promise<() => void>, first: () => Promise<T>, during: () => Promise<U>) {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  let reached!: () => void;
  const atGate = new Promise<void>((resolve) => { reached = resolve; });
  const restore = await park(async () => { reached(); await gate; });
  try {
    const firstCall = first();
    await Promise.race([atGate, firstCall.then(() => { throw new Error('the first request finished before the gate'); })]);
    const second = await during();
    release();
    return { first: await firstCall, second };
  } finally {
    restore();
  }
}

/** Parks the close between its ledger read and its transaction: right after it read the unpaid Qoldiq. */
const parkClose = async (hold: () => Promise<void>) => {
  let held = false;
  const { waiterPayService } = await import('../src/main/server/services/waiter-pay.service');
  const original = waiterPayService.owedByWaiter.bind(waiterPayService);
  const spy = vi.spyOn(waiterPayService, 'owedByWaiter').mockImplementation(async () => {
    const rows = await original();
    if (!held) { held = true; await hold(); }
    return rows;
  });
  return () => spy.mockRestore();
};

let suv: string;
let openId: string;

beforeAll(async () => {
  setClock(at(`${D1}T09:00`));
  env = await boot('day-close-races');
  w = await buildWorld(env.base);
  setClock(at(`${D1}T10:00`));
  suv = (await w.admin.post('/api/expenses', { amount: 10000, reason: 'Suv', paymentMethod: 'CASH' })).id;
});
afterAll(async () => {
  printer.restore();
  await env?.close();
});

describe('J1: money back-dated into a window while its close is being made', () => {
  it('[D13] an undo of a pre-count expense that commits between the close\'s read and its transaction: the close is refused, the retry counts it', async () => {
    setClock(at(`${D1}T20:00`));
    await w.relogin();
    // Kutilgan 50 000 − 10 000 = 40 000 as the screen sees it.
    const body = { opening: 50000, counted: 40000, carryOver: 40000, expectedSeen: 40000 };
    const { first: closed, second: undone } = await interleave(
      (hold) => parkClose(hold),
      () => close(body),
      () => w.admin.call('POST', `/api/expenses/${suv}/reverse`, { note: 'Xato kiritildi' }),
    );
    expect({ undo: undone.status, close: [closed.status, closed.body?.error?.code], rows: await env.prisma.dayClose.count() })
      .toEqual({ undo: 200, close: [409, 'DAY_CLOSE_STALE'], rows: 0 });
    // The new Kutilgan is not known where this is refused: the message quotes none (K6).
    expect([closed.body.error.message, closed.body.error.details?.expected])
      .toEqual(["Kassa o'zgardi. Qaytadan oching va yangi Kutilganni ko'ring.", undefined]);

    setClock(at(`${D1}T20:01`));
    await w.relogin();
    const p = await w.admin.get('/api/day-close/current');
    const retry = await close({ opening: 50000, counted: 50000, carryOver: 50000, expectedSeen: 50000 });
    expect({ cashOut: n(p.cashOut), status: retry.status, atClose: n(retry.body.close.expectedAtClose), corrected: retry.body.close.corrected })
      .toEqual({ cashOut: 0, status: 201, atClose: 50000, corrected: false });
  });
});

describe('J4: a correction lands in the count that covers its moment (K2)', () => {
  it('[D13] a correction dated inside D1\'s window moves D1\'s count; one dated after the count is not moved into it', async () => {
    setClock(at(`${D2}T08:00`));
    await w.relogin();
    // The form's noon for D1: inside D1's window [D1 05:00, D1 20:00). Kutilgan 50 000 → 49 000.
    const r = await w.admin.call('POST', '/api/expenses', { amount: 1000, reason: 'Kech yozilgan', paymentMethod: 'CASH', occurredAt: at(`${D1}T12:00`).toISOString(), correction: true });
    const row = await env.prisma.expense.findFirstOrThrow({ where: { reason: 'Kech yozilgan' } });
    expect({ status: r.status, day: r.body.tradingDay, correction: r.body.isCorrection, at: row.occurredAt.toISOString() })
      .toEqual({ status: 201, day: D1, correction: true, at: at(`${D1}T12:00`).toISOString() });
    expect(n((await closeOf(D1)).expected)).toBe(49000);

    // D1 23:00 is after D1's count and no later count exists yet: it stays at 23:00, in the open
    // window, and D1's count does not move. Undone, the open window is as it was.
    const before = await w.admin.get('/api/day-close/current');
    const late = await w.admin.call('POST', '/api/expenses', { amount: 700, reason: 'Kechki yozuv', paymentMethod: 'CASH', occurredAt: at(`${D1}T23:00`).toISOString(), correction: true });
    const lateRow = await env.prisma.expense.findFirstOrThrow({ where: { reason: 'Kechki yozuv' } });
    setClock(at(`${D2}T08:01`));
    const during = await w.admin.get('/api/day-close/current');
    expect({ status: late.status, at: lateRow.occurredAt.toISOString(), d1: n((await closeOf(D1)).expected), open: n(during.cashOut) - n(before.cashOut) })
      .toEqual({ status: 201, at: at(`${D1}T23:00`).toISOString(), d1: 49000, open: 700 });
    const undo = await w.admin.call('POST', `/api/expenses/${lateRow.id}/reverse`, { note: 'Xato', correction: true });
    setClock(at(`${D2}T08:02`));
    const after = await w.admin.get('/api/day-close/current');
    expect({ undo: undo.status, open: n(after.cashOut), d1: n((await closeOf(D1)).expected) }).toEqual({ undo: 200, open: n(before.cashOut), d1: 49000 });
  });
});

describe('J1: the same with an entry dated before the count', () => {
  it('[D13] a client-sent pre-count time that commits after the close\'s stamp refuses the close; the retry counts it', async () => {
    setClock(at(`${D2}T10:00`));
    await w.relogin();
    await w.admin.post('/api/expenses', { amount: 6000, reason: 'Gaz', paymentMethod: 'CASH' });
    // A bill still open at the count (Osh + Xizmat haqi, 50 000 naqd): it belongs to the next close.
    openId = await openOrder(w.w2, w.nextTable(), [[w.items.osh, 1], [w.items.xizmat, 1]]);
    await sendOrder(w.w2, openId);
    setClock(at(`${D2}T20:00`));
    await w.relogin();
    // Window starts at D1's count: opening 50 000 (D1's Ertaga qoladi) − 6 000 = 44 000.
    const { first: closed, second: created } = await interleave(
      (hold) => parkClose(hold),
      () => close({ counted: 44000, carryOver: 0, expectedSeen: 44000 }),
      () => w.admin.call('POST', '/api/expenses', { amount: 2000, reason: 'Unutilgan', paymentMethod: 'CASH', occurredAt: at(`${D2}T15:00`).toISOString() }),
    );
    expect({ created: created.status, close: [closed.status, closed.body?.error?.code], d2: await env.prisma.dayClose.count({ where: { day: D2 } }) })
      .toEqual({ created: 201, close: [409, 'DAY_CLOSE_STALE'], d2: 0 });
    expect(closed.body.error.message).toBe("Kassa o'zgardi. Qaytadan oching va yangi Kutilganni ko'ring.");

    setClock(at(`${D2}T20:01`));
    await w.relogin();
    const retry = await close({ counted: 42000, carryOver: 0, expectedSeen: 42000 });
    expect({ status: retry.status, atClose: n(retry.body.close.expectedAtClose), corrected: retry.body.close.corrected })
      .toEqual({ status: 201, atClose: 42000, corrected: false });
  });

  // Task 5's open-orders rule, followed through: the bill open at the count is paid after it.
  it('[D12] the order open at the count, confirmed in cash afterwards, is in the next close\'s preview and not in the closed one', async () => {
    const closedBefore = await closeOf(D2);
    setClock(at(`${D2}T20:02`));
    await w.relogin();
    expect((await w.admin.get('/api/day-close/current')).openOrders).toBe(1);
    const paid = await w.admin.call('POST', `/api/orders/${openId}/confirm`, { payments: [{ method: 'CASH', amount: 50000 }] });
    // A window ends just before its moment: look a minute later.
    setClock(at(`${D2}T20:03`));
    const closedAfter = await closeOf(D2);
    const next = await w.admin.get('/api/day-close/current');
    expect({
      paid: paid.status,
      closed: [n(closedAfter.cashIn), n(closedAfter.expected)],
      unchanged: [n(closedBefore.cashIn), n(closedBefore.expected)],
      next: [n(next.cashIn), next.windowStart, next.openOrders],
    }).toEqual({
      paid: 200,
      closed: [0, 42000],
      unchanged: [0, 42000],
      next: [50000, at(`${D2}T20:01`).toISOString(), 0],
    });
  });
});

describe('J3: two corrections of one count', () => {
  it('[D12] the second one\'s audit "before" is the first one\'s "after"; a PATCH that changes nothing writes nothing', async () => {
    setClock(at(`${D2}T20:30`));
    await w.relogin();
    const c = await closeOf(D2);
    const patch = (counted: number) => w.admin.call('PATCH', `/api/day-close/${c.id}`, { counted, carryOver: 0 });
    const { dayCloseRepo } = await import('../src/main/server/repositories/dayClose.repo');
    const original = dayCloseRepo.findById.bind(dayCloseRepo);
    const { first, second } = await interleave(
      async (hold) => {
        let held = false;
        const spy = vi.spyOn(dayCloseRepo, 'findById').mockImplementation(async (id: string, tx?: any) => {
          const row = await original(id, tx);
          if (!held && !tx) { held = true; await hold(); }
          return row;
        });
        return () => spy.mockRestore();
      },
      () => patch(41000),
      () => patch(40000),
    ).then((r) => ({ first: r.first, second: r.second }));
    expect([first.status, second.status]).toEqual([200, 200]);
    const audits = await env.prisma.auditLog.findMany({ where: { action: 'DAY_CLOSE_CORRECTED' }, orderBy: { createdAt: 'asc' } });
    const metas = audits.map((a) => a.metadata as any);
    // 42 000 counted at the close → 40 000 (the one that ran first) → 41 000 (the one held).
    expect(metas.map((m) => [m.before.counted, m.after.counted])).toEqual([[42000, 40000], [40000, 41000]]);
    expect(metas[1].before).toMatchObject({ diff: -2000, handedOver: 40000 });
    expect(metas[1].after).toMatchObject({ diff: -1000, handedOver: 41000 });

    const spy = vi.spyOn(env.svc.telegram, 'sendMessage').mockResolvedValue('SENT');
    const same = await patch(41000);
    const sent = spy.mock.calls.length;
    spy.mockRestore();
    expect({ status: same.status, counted: n(same.body.close.counted), audits: await env.prisma.auditLog.count({ where: { action: 'DAY_CLOSE_CORRECTED' } }), sent })
      .toEqual({ status: 200, counted: 41000, audits: 2, sent: 0 });
  });
});

describe('K6: a count correction is marked, and two at once message their own figures', () => {
  it('[K6] a retyped Sanaldi marks the close countCorrected while Kutilgan did not move', async () => {
    const c = await closeOf(D2);
    expect({ corrected: c.corrected, countCorrected: c.countCorrected }).toEqual({ corrected: false, countCorrected: true });
  });

  it('[K6] each owner message carries the figures of its own transaction', async () => {
    setClock(at(`${D2}T20:40`));
    await w.relogin();
    const c = await closeOf(D2); // counted 41 000 after J3
    const patch = (counted: number) => w.admin.call('PATCH', `/api/day-close/${c.id}`, { counted, carryOver: 0 });
    const send = vi.spyOn(env.svc.telegram, 'sendMessage').mockResolvedValue('SENT');
    const { dayCloseRepo } = await import('../src/main/server/repositories/dayClose.repo');
    const original = dayCloseRepo.findById.bind(dayCloseRepo);
    let msgs: string[] = [];
    try {
      // The first correction is parked after its commit (its second read outside a transaction),
      // while the second runs to its end.
      await interleave(
        async (hold) => {
          let outside = 0;
          const spy = vi.spyOn(dayCloseRepo, 'findById').mockImplementation(async (id: string, tx?: any) => {
            const row = await original(id, tx);
            if (!tx) {
              outside += 1;
              if (outside === 2) await hold();
            }
            return row;
          });
          return () => spy.mockRestore();
        },
        () => patch(39000),
        () => patch(38000),
      );
      msgs = send.mock.calls.map((x) => String(x[0])).filter((t) => t.includes('Kun yopilishi tuzatildi'));
    } finally {
      send.mockRestore();
    }
    expect(msgs).toHaveLength(2);
    // The second (38 000) told first; the parked one (41 000 → 39 000) must not quote 38 000.
    expect(msgs.some((t) => t.includes("Sanaldi: <b>39 000</b> → <b>38 000</b> so'm"))).toBe(true);
    expect(msgs.some((t) => t.includes("Sanaldi: <b>41 000</b> → <b>39 000</b> so'm"))).toBe(true);
  });

  it('[K6] a close refused because the previous Ertaga qoladi was corrected meanwhile quotes the true new Kutilgan', async () => {
    setClock(at('2026-09-30T20:00'));
    await w.relogin();
    const prev = await closeOf(D2);
    // Ertalab kassada 0 (D2 left nothing) + the 50 000 bill paid at D2 20:02 = 50 000 on screen.
    const p = await w.admin.get('/api/day-close/current');
    expect(n(p.expected)).toBe(50000);
    const { first: closed, second: fixed } = await interleave(
      (hold) => parkClose(hold),
      () => close({ counted: 50000, carryOver: 0, expectedSeen: 50000 }),
      () => w.admin.call('PATCH', `/api/day-close/${prev.id}`, { counted: n(prev.counted), carryOver: 1000 }),
    );
    // Ertalab kassada is now 1 000: the new Kutilgan is 51 000, and the message says so.
    expect({ fixed: fixed.status, close: [closed.status, closed.body?.error?.code, closed.body?.error?.message] })
      .toEqual({ fixed: 200, close: [409, 'DAY_CLOSE_STALE', "Kassa o'zgardi: Kutilgan endi 51 000. Qayta tekshiring."] });
  });
});
