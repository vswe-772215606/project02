/* eslint-disable @typescript-eslint/no-explicit-any */
// An avans once money came back on it, or once it was written off, cannot be undone; an undone
// avans takes no return; returns never exceed the avans. Each day below holds only the events of
// its own test, so its money words are hand-computed in full.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { expenseRepo } from '../src/main/server/repositories/expense.repo';
import { at, boot, buildWorld, capturePrints, moneyWords, setClock, type Env, type World } from './harness';

const printer = capturePrints();
let env: Env;
let w: World;

const words = async (day: string) => moneyWords((await env.svc.reports.dailyLedger(day)).money);
const answer = (r: { status: number; body: any }) => [r.status, r.body?.error?.code ?? null];
const zeroDay = {
  sotuv: 0, xizmatHaqi: 0, tanNarx: 0,
  kirim: { naqd: 0, karta: 0, jami: 0 }, chiqim: { naqd: 0, karta: 0, jami: 0 },
  xarajat: 0, kassa: 0, foyda: 0,
};
const naqd = (v: number) => ({ naqd: v, karta: 0, jami: v });

const moveTo = async (local: string) => {
  setClock(at(local));
  await w.relogin();
};
const giveAvans = async (reason: string, amount: number) =>
  (await w.admin.post('/api/expenses', { amount, reason, repayable: true })).id as string;
const giveReturn = (id: string, amount: number) => w.admin.call('POST', `/api/expenses/${id}/returns`, { amount });
const undo = (id: string, correction = false) =>
  w.admin.call('POST', `/api/expenses/${id}/reverse`, correction ? { note: 'Xato yozildi', correction: true } : { note: 'Xato yozildi' });
const untouched = async (id: string) => {
  const row = await env.prisma.expense.findUniqueOrThrow({ where: { id } });
  return {
    status: row.status,
    reversalRows: await env.prisma.expense.count({ where: { reversedExpenseId: id } }),
    reversedAudit: await env.prisma.auditLog.count({ where: { action: 'EXPENSE_REVERSED', entityId: id } }),
  };
};

/**
 * Holds the first request at its read of the row made outside any transaction (its pre-check),
 * runs the second request to the end, then lets the first go on with the row it read before.
 * Only the first request's own transaction can then see what the second did.
 */
const heldBehind = async (id: string, first: () => Promise<{ status: number; body: any }>, second: () => Promise<{ status: number; body: any }>) => {
  const original = expenseRepo.findById.bind(expenseRepo);
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  let reached!: () => void;
  const atGate = new Promise<void>((resolve) => { reached = resolve; });
  let held = false;
  const spy = vi.spyOn(expenseRepo, 'findById').mockImplementation(async (rowId: string, tx?: any) => {
    const row = await original(rowId, tx);
    if (!held && !tx && rowId === id) { held = true; reached(); await gate; }
    return row;
  });
  try {
    const firstRunning = first();
    await atGate;
    const secondDone = await second();
    release();
    return { first: await firstRunning, second: secondDone };
  } finally {
    spy.mockRestore();
  }
};

beforeAll(async () => {
  setClock(at('2026-11-03T09:00'));
  env = await boot('avans-undo-return');
  w = await buildWorld(env.base);
});
afterAll(async () => {
  printer.restore();
  await env?.close();
});

describe('[L1] an avans with returns or a write-off cannot be undone', () => {
  // The review's scenario. 3 Nov: avans 100 000 given, 40 000 back. 4 Nov: 10 000 back, the rest
  // written off (loss 100 000 - 40 000 - 10 000 = 50 000). 6 Nov: an undo as a correction of 3 Nov.
  //   3 Nov: Kirim naqd 40 000, Chiqim naqd 100 000, Kassa 40 000 - 100 000 = -60 000, Xarajat 0.
  //   4 Nov: Kirim naqd 10 000, Chiqim 0, Kassa 10 000, Xarajat 50 000, Foyda 0 - 0 - 50 000 = -50 000.
  it('returned in part and written off, undone as a correction days later: 409, and neither day moves', async () => {
    await moveTo('2026-11-03T10:00');
    const id = await giveAvans('Oshpazga avans (qaytgan, yozilgan)', 100000);
    await moveTo('2026-11-03T12:00');
    expect((await giveReturn(id, 40000)).status).toBe(201);
    await moveTo('2026-11-04T10:00');
    expect((await giveReturn(id, 10000)).status).toBe(201);
    await moveTo('2026-11-04T11:00');
    expect((await w.admin.call('POST', `/api/expenses/${id}/write-off`, { reason: 'Ishdan ketdi' })).status).toBe(200);

    const day3 = { ...zeroDay, kirim: naqd(40000), chiqim: naqd(100000), kassa: -60000 };
    const day4 = { ...zeroDay, kirim: naqd(10000), xarajat: 50000, kassa: 10000, foyda: -50000 };
    expect({ d3: await words('2026-11-03'), d4: await words('2026-11-04') }).toEqual({ d3: day3, d4: day4 });

    await moveTo('2026-11-06T10:00');
    const corrections = await env.prisma.auditLog.count({ where: { action: 'DAY_CORRECTED' } });
    const r = await undo(id, true);
    expect(answer(r)).toEqual([409, 'AVANS_WRITTEN_OFF']);
    expect(r.body.error.message).toBe("Bu avans yo'qotish deb yozilgan — bekor qilib bo'lmaydi.");
    expect(await untouched(id)).toEqual({ status: 'ACTIVE', reversalRows: 0, reversedAudit: 0 });
    expect(await env.prisma.auditLog.count({ where: { action: 'DAY_CORRECTED' } })).toBe(corrections);
    expect({ d3: await words('2026-11-03'), d4: await words('2026-11-04') }).toEqual({ d3: day3, d4: day4 });
  });

  // 6 Nov: avans 30 000, 5 000 back. Kirim naqd 5 000, Chiqim naqd 30 000, Kassa -25 000.
  it('money came back on it: 409 AVANS_HAS_RETURNS in Uzbek, nothing written', async () => {
    await moveTo('2026-11-06T11:00');
    const id = await giveAvans('Bozorchiga avans (qaytgan)', 30000);
    await moveTo('2026-11-06T11:30');
    expect((await giveReturn(id, 5000)).status).toBe(201);
    await moveTo('2026-11-06T12:00');
    const before = await words('2026-11-06');
    const r = await undo(id);
    expect(answer(r)).toEqual([409, 'AVANS_HAS_RETURNS']);
    expect(r.body.error.message).toBe("Bu avansdan pul qaytgan. Avval qaytgan pulni hisobga oling — avansni bekor qilib bo'lmaydi.");
    expect(await untouched(id)).toEqual({ status: 'ACTIVE', reversalRows: 0, reversedAudit: 0 });
    expect(await words('2026-11-06')).toEqual(before);
  });

  // 7 Nov: avans 20 000 written off whole. Chiqim naqd 20 000, Xarajat 20 000, Kassa -20 000, Foyda -20 000.
  it('written off with nothing back: 409 AVANS_WRITTEN_OFF, nothing written', async () => {
    await moveTo('2026-11-07T10:00');
    const id = await giveAvans('Avans (yozilgan)', 20000);
    expect((await w.admin.call('POST', `/api/expenses/${id}/write-off`, { reason: 'Topilmadi' })).status).toBe(200);
    const r = await undo(id);
    expect(answer(r)).toEqual([409, 'AVANS_WRITTEN_OFF']);
    expect(await untouched(id)).toEqual({ status: 'ACTIVE', reversalRows: 0, reversedAudit: 0 });
    expect(await words('2026-11-07')).toEqual({ ...zeroDay, chiqim: naqd(20000), xarajat: 20000, kassa: -20000, foyda: -20000 });
  });

  // 8 Nov: avans 25 000 given and undone the same day: the undo nets it, every word 0.
  it('a plain avans (nothing back, not written off) is still undone', async () => {
    await moveTo('2026-11-08T10:00');
    const id = await giveAvans('Avans (xato)', 25000);
    const r = await undo(id);
    expect(r.status).toBe(200);
    expect(await untouched(id)).toEqual({ status: 'REVERSED', reversalRows: 1, reversedAudit: 1 });
    expect(await words('2026-11-08')).toEqual(zeroDay);
  });

  // 9 Nov: avans 100 000. The undo reads the row first, then the 60 000 return lands before its
  // transaction. The return wins: Kirim naqd 60 000, Chiqim naqd 100 000, Kassa -40 000.
  it('a return and an undo at once, the return first: the undo is refused and the ledger keeps the return', async () => {
    await moveTo('2026-11-09T10:00');
    const id = await giveAvans('Avans (poyga 1)', 100000);
    const { first: undone, second: returned } = await heldBehind(id, () => undo(id), () => giveReturn(id, 60000));
    expect(returned.status).toBe(201);
    expect(answer(undone)).toEqual([409, 'AVANS_HAS_RETURNS']);
    expect(await untouched(id)).toEqual({ status: 'ACTIVE', reversalRows: 0, reversedAudit: 0 });
    expect(await env.prisma.expenseReturn.count({ where: { expenseId: id } })).toBe(1);
    expect(await words('2026-11-09')).toEqual({ ...zeroDay, kirim: naqd(60000), chiqim: naqd(100000), kassa: -40000 });
  });
});

/** Holds each request at its pre-check read until both have read: both pass it before either writes. */
const bothPastPreCheck = async (id: string, run: () => Promise<Array<{ status: number; body: any }>>) => {
  const original = expenseRepo.findById.bind(expenseRepo);
  let readers = 0;
  let open!: () => void;
  const bothRead = new Promise<void>((resolve) => { open = resolve; });
  const spy = vi.spyOn(expenseRepo, 'findById').mockImplementation(async (rowId: string, tx?: any) => {
    const row = await original(rowId, tx);
    if (!tx && rowId === id && readers < 2) { readers += 1; if (readers === 2) open(); await bothRead; }
    return row;
  });
  try {
    const answers = await run();
    expect(readers, 'both requests made the pre-check read').toBe(2);
    return answers;
  } finally {
    spy.mockRestore();
  }
};

describe('[L2] no return on an undone avans, and returns never exceed the avans', () => {
  const search = (qs: string) => w.admin.get(`/api/expenses/search?${qs}`);

  // 10 Nov: "Kutish avansi A" 50 000 given and undone the same day; "Kutish avansi B" 30 000 given,
  // 10 000 back. Chiqim naqd 50 000 - 50 000 + 30 000 = 30 000; Kirim naqd 10 000; Kassa -20 000.
  // Qaytishi kutilayotgan avans = B's 30 000 - 10 000 = 20 000 (A is undone: nothing is owed back);
  // Bekor qilingan = A's undo row, 50 000.
  it('an undone avans is not open: not listed, CANCELLED, out of the pending figure, and a return is refused', async () => {
    await moveTo('2026-11-10T10:00');
    const a = await giveAvans('Kutish avansi A', 50000);
    const b = await giveAvans('Kutish avansi B', 30000);
    await moveTo('2026-11-10T10:30');
    expect((await undo(a)).status).toBe(200);
    expect((await giveReturn(b, 10000)).status).toBe(201);

    const day = await w.admin.get('/api/expenses?date=2026-11-10');
    expect({ pendingAvans: day.totals.pendingAvans, reversedToday: day.totals.reversedToday }).toEqual({ pendingAvans: '20000', reversedToday: '50000' });
    expect(day.items.find((i: any) => i.id === a).repayStatus).toBe('CANCELLED');

    await moveTo('2026-11-11T10:00');
    const open = await search('openRepayable=true&limit=500');
    expect(open.items.map((i: any) => i.id)).not.toContain(a);
    expect(open.items.map((i: any) => i.id)).toContain(b);

    // Search for both: the matching rows are A (REVERSED, +50 000), its undo (-50 000) and B (+30 000).
    const found = await search(`q=${encodeURIComponent('Kutish avansi')}`);
    expect(found.items).toHaveLength(3);
    expect(found.totals).toEqual({ net: '30000', pendingAvans: '20000', reversed: '50000' });

    const r = await giveReturn(a, 50000);
    expect(answer(r)).toEqual([409, 'AVANS_REVERSED']);
    expect(await env.prisma.expenseReturn.count({ where: { expenseId: a } })).toBe(0);
    expect(await words('2026-11-11')).toEqual(zeroDay);
    expect(await words('2026-11-10')).toEqual({ ...zeroDay, kirim: naqd(10000), chiqim: naqd(30000), kassa: -20000 });
  });

  // 12 Nov: avans 100 000. The return reads the row first, then the undo lands before its
  // transaction. The undo wins: given and undone the same day, every word 0, no return booked.
  it('a return and an undo at once, the undo first: the return is refused and no Kirim is booked', async () => {
    await moveTo('2026-11-12T10:00');
    const id = await giveAvans('Avans (poyga 2)', 100000);
    const { first: returned, second: undone } = await heldBehind(id, () => giveReturn(id, 60000), () => undo(id));
    expect(undone.status).toBe(200);
    expect(answer(returned)).toEqual([409, 'AVANS_REVERSED']);
    expect(await env.prisma.expenseReturn.count({ where: { expenseId: id } })).toBe(0);
    expect(await words('2026-11-12')).toEqual(zeroDay);
  });

  // 13 Nov: avans 100 000; two returns of 60 000 at once. One lands: remaining 100 000 - 60 000 = 40 000.
  // Kirim naqd 60 000, Chiqim naqd 100 000, Kassa -40 000.
  it('two returns of 60 000 at once on a 100 000 avans: one accepted, one refused, 40 000 remains', async () => {
    await moveTo('2026-11-13T10:00');
    const id = await giveAvans('Avans (ikki qaytim)', 100000);
    const both = await bothPastPreCheck(id, () => Promise.all([1, 2].map(() => giveReturn(id, 60000))));
    expect(both.map(answer).sort()).toEqual([[201, null], [400, 'VALIDATION']]);
    expect(both.find((r) => r.status === 400)!.body.error.message).toBe('Qaytgan summa qoldiqdan oshib ketmasligi kerak (qoldiq: 40000)');
    expect(await env.prisma.expenseReturn.count({ where: { expenseId: id } })).toBe(1);
    const row = (await search(`q=${encodeURIComponent('Avans (ikki qaytim)')}`)).items[0];
    expect({ remaining: row.remainingAmount, status: row.repayStatus }).toEqual({ remaining: '40000', status: 'PARTIAL' });
    expect(await words('2026-11-13')).toEqual({ ...zeroDay, kirim: naqd(60000), chiqim: naqd(100000), kassa: -40000 });
  });
});

describe('[L5] an expense cannot be dated later than now', () => {
  // 14 Nov at 10:00: an expense dated 23:30 the same trading day would leave a 20:00 count short.
  it('an occurredAt later today is refused with 400 in Uzbek; nothing is written; up to 60 s ahead is accepted', async () => {
    await moveTo('2026-11-14T10:00');
    const before = await env.prisma.expense.count();
    const r = await w.admin.call('POST', '/api/expenses', { amount: 15000, reason: 'Gaz (kelajak)', occurredAt: at('2026-11-14T23:30').toISOString() });
    expect(answer(r)).toEqual([400, 'FUTURE_MOMENT']);
    expect(r.body.error.message).toBe("Kelajakdagi vaqt bilan chiqim yozib bo'lmaydi.");
    expect(await env.prisma.expense.count()).toBe(before);
    expect(await words('2026-11-14')).toEqual(zeroDay);

    const skew = await w.admin.call('POST', '/api/expenses', { amount: 15000, reason: 'Gaz (soat farqi)', occurredAt: new Date(at('2026-11-14T10:00').getTime() + 60_000).toISOString() });
    expect(skew.status).toBe(201);
    expect(await words('2026-11-14')).toEqual({ ...zeroDay, chiqim: naqd(15000), xarajat: 15000, kassa: -15000, foyda: -15000 });
  });
});
