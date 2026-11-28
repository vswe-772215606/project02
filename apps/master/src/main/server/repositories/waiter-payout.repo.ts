import { OrderStatus, Prisma } from '@prisma/client';
import { getPrisma } from '../lib/prisma';

type Tx = Prisma.TransactionClient;

const payoutInclude = {
  waiter: { select: { id: true, fullName: true } },
  createdBy: { select: { id: true, fullName: true } },
} satisfies Prisma.WaiterPayoutInclude;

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

  /** waiterId → Σ payouts paid in the range (open-ended when `end` is left out), or (no range) ever. */
  async sumByWaiter(range?: { start: Date; end?: Date }, tx?: Tx) {
    const groups = await (tx ?? getPrisma()).waiterPayout.groupBy({
      by: ['waiterId'],
      where: range ? { paidAt: { gte: range.start, ...(range.end ? { lt: range.end } : {}) } } : undefined,
      _sum: { amount: true },
    });
    return new Map(groups.map((g) => [g.waiterId, g._sum.amount ?? new Prisma.Decimal(0)]));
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
