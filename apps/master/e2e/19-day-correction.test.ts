/* eslint-disable @typescript-eslint/no-explicit-any */
// Day corrections (money rules D13, D23): the one service every change to a past day goes through.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { at, boot, buildWorld, capturePrints, sale, setClock, type Env, type World } from './harness';

const printer = capturePrints();
let env: Env;
let w: World;
const D1 = '2026-09-28';
const D2 = '2026-09-29';
let svc: typeof import('../src/main/server/services/day-correction.service').dayCorrectionService;

const gas = (amount: number) => (tx: any) =>
  tx.expense.create({ data: { categoryId: 'seed-cat-operational', amount, reason: 'Gaz', occurredAt: at(`${D1}T12:00`), createdById: 'seed-admin' } });

const messagesDuring = async (fn: () => Promise<unknown>) => {
  const spy = vi.spyOn(env.svc.telegram, 'sendMessage');
  try {
    await fn();
    return spy.mock.calls.map((c) => String(c[0])).filter((t) => t.includes("O'tgan kun tuzatildi"));
  } finally {
    spy.mockRestore();
  }
};

beforeAll(async () => {
  setClock(at(`${D1}T10:00`));
  env = await boot('day-correction');
  w = await buildWorld(env.base);
  svc = (await import('../src/main/server/services/day-correction.service')).dayCorrectionService;
  // Osh ×2: Sotuv 90 000, tan narx 2 × 25 000 → Foyda 40 000.
  await sale(w, w.w1, [[w.items.osh, 2]], { payments: [{ method: 'CASH', amount: 90000 }] });
  setClock(at(`${D2}T11:00`));
});
afterAll(async () => {
  printer.restore();
  await env?.close();
});

describe('Day corrections', () => {
  it('[D13] a correction recomputes the day, writes one audit row and tells the owner profit before and after', async () => {
    let r: any;
    const messages = await messagesDuring(async () => {
      r = await svc.apply({ tradingDay: D1, actorUserId: 'seed-admin', what: "Chiqim qo'shildi: Gaz — 15 000 so'm", entityType: 'Expense', write: gas(15000), entityIdOf: (e: any) => e.id });
    });
    const audits = await env.prisma.auditLog.findMany({ where: { action: 'DAY_CORRECTED' } });
    expect({
      before: r.before.profit,
      after: r.after.profit,
      ledger: (await env.svc.reports.dailyLedger(D1)).pnl.profit,
      audits: audits.map((a) => ({ user: a.userId, entityId: a.entityId, meta: a.metadata })),
      messages,
    }).toEqual({
      before: '40000',
      after: '25000',
      ledger: '25000',
      audits: [{
        user: 'seed-admin',
        entityId: D1,
        meta: { tradingDay: D1, what: "Chiqim qo'shildi: Gaz — 15 000 so'm", sourceEntityType: 'Expense', sourceEntityId: r.result.id, before: { profit: '40000' }, after: { profit: '25000' } },
      }],
      messages: ["<b>O'tgan kun tuzatildi</b>\nKun: 28.09.2026\nNima: Chiqim qo'shildi: Gaz — 15 000 so'm\nKim: Admin\nFoyda: 40 000 → 25 000 so'm"],
    });
  });

  it('[D13] two corrections at once run one after the other: the second starts where the first ended', async () => {
    await Promise.all([
      svc.apply({ tradingDay: D1, actorUserId: 'seed-admin', what: 'a', entityType: 'Expense', write: gas(10000) }),
      svc.apply({ tradingDay: D1, actorUserId: 'seed-admin', what: 'b', entityType: 'Expense', write: gas(5000) }),
    ]);
    // Read the chain from the figures, not from createdAt: two rows can share a millisecond.
    const rows = (await env.prisma.auditLog.findMany({ where: { action: 'DAY_CORRECTED' } }))
      .map((a) => [(a.metadata as any).before.profit, (a.metadata as any).after.profit] as [string, string])
      .filter(([before]) => before !== '40000');
    const first = rows.find(([before]) => before === '25000');
    const second = rows.find((r) => r !== first);
    expect({ count: rows.length, firstStarts: first?.[0], secondStartsAtFirstEnd: second?.[0] === first?.[1], ends: second?.[1] })
      .toEqual({ count: 2, firstStarts: '25000', secondStartsAtFirstEnd: true, ends: '10000' });
  });

  it('[D13] a correction whose write fails changes nothing, writes no audit row and tells no one', async () => {
    const expenses = await env.prisma.expense.count();
    const audits = await env.prisma.auditLog.count({ where: { action: 'DAY_CORRECTED' } });
    const messages = await messagesDuring(async () => {
      await expect(svc.apply({
        tradingDay: D1, actorUserId: 'seed-admin', what: 'x', entityType: 'Expense',
        write: async (tx) => { await gas(99000)(tx); throw new Error('refused'); },
      })).rejects.toThrow('refused');
    });
    expect({
      expenses: await env.prisma.expense.count(),
      audits: await env.prisma.auditLog.count({ where: { action: 'DAY_CORRECTED' } }),
      messages: messages.length,
      profit: (await env.svc.reports.dailyLedger(D1)).pnl.profit,
    }).toEqual({ expenses, audits, messages: 0, profit: '10000' });
  });

  it('every trading day before today is closed (05:00 boundary)', async () => {
    setClock(at(`${D2}T11:00`));
    const at1100 = [await svc.isClosedDay(D1), await svc.isClosedDay(D2)];
    setClock(at('2026-09-30T04:30')); // still D2's trading day
    const at0430 = await svc.isClosedDay(D2);
    setClock(at(`${D2}T11:00`));
    expect({ at1100, at0430 }).toEqual({ at1100: [true, false], at0430: false });
  });
});
