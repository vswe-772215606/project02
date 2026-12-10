import { OrderStatus, Prisma } from '@prisma/client';
import { getPrisma } from '../lib/prisma';

type Tx = Prisma.TransactionClient;

const payoutInclude = {
  waiter: { select: { id: true, fullName: true } },
  createdBy: { select: { id: true, fullName: true } },
} satisfies Prisma.WaiterPayoutInclude;

/**
 * A run of trading days, as keys and as instants: [fromKey, toKey] inclusive and
 * [start, end) half-open name the same days. Without `toKey`/`end` it is open-ended.
 */
export type CountedDays = { fromKey: string; toKey?: string; start: Date; end?: Date };

/**
 * The payouts Maoshlar counts in a run of days: one with a period counts on the
 * period's last day, one without counts on the day it was paid. Day keys are
 * "YYYY-MM-DD", so they compare as text. The cash ledger does not use this: cash
 * leaves the till when it is paid (`listForRange`).
 */
function countedIn(days: CountedDays): Prisma.WaiterPayoutWhereInput {
  return {
    OR: [
      { periodTo: { gte: days.fromKey, ...(days.toKey ? { lte: days.toKey } : {}) } },
      { periodTo: null, paidAt: { gte: days.start, ...(days.end ? { lt: days.end } : {}) } },
    ],
  };
}

export const waiterPayoutRepo = {
  async create(data: Prisma.WaiterPayoutCreateInput, tx: Tx) {
    return tx.waiterPayout.create({ data, include: payoutInclude });
  },

  /** Payouts paid in [start, end), newest first, optionally one waiter's. */
  async listForRange(start: Date, end: Date, waiterId?: string, tx?: Tx) {
    return (tx ?? getPrisma()).waiterPayout.findMany({
      where: { paidAt: { gte: start, lt: end }, ...(waiterId ? { waiterId } : {}) },
      include: payoutInclude,
      orderBy: [{ paidAt: 'desc' }, { createdAt: 'desc' }],
    });
  },

  /** Payouts Maoshlar counts in the days, newest first (see `countedIn`). */
  async listCountedIn(days: CountedDays, tx?: Tx) {
    return (tx ?? getPrisma()).waiterPayout.findMany({
      where: countedIn(days),
      include: payoutInclude,
      orderBy: [{ paidAt: 'desc' }, { createdAt: 'desc' }],
    });
  },

  /** waiterId → Σ payouts Maoshlar counts in the days (see `countedIn`). */
  async sumCountedByWaiter(days: CountedDays, tx?: Tx) {
    const groups = await (tx ?? getPrisma()).waiterPayout.groupBy({
      by: ['waiterId'],
      where: countedIn(days),
      _sum: { amount: true },
    });
    return new Map(groups.map((g) => [g.waiterId, g._sum.amount ?? new Prisma.Decimal(0)]));
  },

  /**
   * Payouts whose period shares a day with a range ending on `toKey` and ends after it
   * (a period never starts after it ends, so starting on or before `toKey` is enough). The
   * range does not count them (they belong to the day their period ends), so they
   * are listed apart, as a warning that the range was paid as part of another one.
   */
  async listOverlappingBeyond(toKey: string, tx?: Tx) {
    return (tx ?? getPrisma()).waiterPayout.findMany({
      where: { periodFrom: { lte: toKey }, periodTo: { gt: toKey } },
      include: payoutInclude,
      orderBy: [{ paidAt: 'desc' }, { createdAt: 'desc' }],
    });
  },

  /** Xizmat haqi and order count per waiter from CLOSED orders, by closedAt. */
  async earnedByWaiter(range: { start: Date; end?: Date }, tx?: Tx) {
    const groups = await (tx ?? getPrisma()).order.groupBy({
      by: ['waiterId'],
      where: {
        status: OrderStatus.CLOSED,
        closedAt: { gte: range.start, ...(range.end ? { lt: range.end } : {}) },
      },
      _sum: { serviceChargeSnapshot: true },
      _count: { _all: true },
    });
    return {
      earned: new Map(groups.map((g) => [g.waiterId, g._sum.serviceChargeSnapshot ?? new Prisma.Decimal(0)])),
      orders: new Map(groups.map((g) => [g.waiterId, g._count._all])),
    };
  },
};
