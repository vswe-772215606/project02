/* eslint-disable @typescript-eslint/no-explicit-any */
// Closing the day with a cash count (money rules D12, §3.3), end to end.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { at, boot, capturePrints, setClock, type Env } from './harness';

const printer = capturePrints();
let env: Env;

beforeAll(async () => {
  setClock(at('2026-09-28T09:00'));
  env = await boot('day-close');
});
afterAll(async () => {
  printer.restore();
  await env?.close();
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
