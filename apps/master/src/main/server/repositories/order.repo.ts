import { OrderStatus, Prisma } from '@prisma/client';
import { getPrisma } from '../lib/prisma';
import { NOT_AUTO_CANCELED } from '../lib/stale-draft';

type Tx = Prisma.TransactionClient;

const LIST_INCLUDE = {
  lines: {
    // `kind` only, deliberately NOT a full `include: { menuItem: true }`.
    // Waiters read order payloads, and menuItem carries costPrice; widening
    // this would put the cost of every dish on the wire for them. Without it
    // `mapToDto` defaults every line on the LIST payload to FOOD, which is
    // what made the confirm ticket clamp the discount against food plus
    // service and dead-end a comped bill in PAYMENT_MISMATCH.
    include: {
      menuItem: { select: { kind: true } },
    },
    orderBy: { createdAt: 'asc' as const },
  },
  waiter: {
    select: {
      id: true,
      fullName: true,
    },
  },
  table: true,
};

/**
 * One status on one trading day [from, to), bucketed by the timestamp that
 * produced the status (see listByStatusAndDateRange).
 */
function statusOnDayWhere(status: OrderStatus, from: Date, to: Date): Prisma.OrderWhereInput {
  const stampedAt = { gte: from, lt: to };
  const bucket =
    status === OrderStatus.CLOSED
      ? { closedAt: stampedAt }
      : status === OrderStatus.CANCELED
        ? { canceledAt: stampedAt }
        : status === OrderStatus.SENT
          ? { sentAt: stampedAt }
          : { createdAt: stampedAt };

  return status === OrderStatus.CANCELED ? { status, ...bucket, AND: [NOT_AUTO_CANCELED] } : { status, ...bucket };
}

export const orderRepo = {
  async create(data: Prisma.OrderCreateInput, tx?: Tx) {
    return (tx ?? getPrisma()).order.create({ data });
  },

  async findById(id: string, tx?: Tx) {
    return (tx ?? getPrisma()).order.findUnique({ where: { id } });
  },

  async findByIdWithDetails(id: string, tx?: Tx) {
    return (tx ?? getPrisma()).order.findUnique({
      where: { id },
      include: {
        lines: {
          include: {
            menuItem: true,
          },
          orderBy: { createdAt: 'asc' },
        },
        payments: {
          orderBy: { createdAt: 'asc' },
        },
        debt: {
          include: {
            repayments: {
              orderBy: [{ paidAt: 'asc' }, { createdAt: 'asc' }],
            },
          },
        },
        table: true,
        waiter: {
          select: {
            id: true,
            fullName: true,
          },
        },
        approvedBy: {
          select: {
            id: true,
            fullName: true,
          },
        },
      },
    });
  },

  async listActive(tx?: Tx) {
    return (tx ?? getPrisma()).order.findMany({
      where: {
        status: {
          notIn: [OrderStatus.CLOSED, OrderStatus.CANCELED],
        },
      },
      include: LIST_INCLUDE,
      orderBy: { createdAt: 'desc' },
    });
  },

  /**
   * How many orders are open right now — the number the update prompt shows so
   * the operator knows what a restart costs. Stated positively rather than as
   * `notIn: [CLOSED, CANCELED]` (which is what `listActive` does) so a status
   * added to the enum later cannot silently join the "open" bucket.
   * `@@index([status])` exists (schema.prisma:342), so this is an indexed count.
   */
  async countOpen(tx?: Tx) {
    return (tx ?? getPrisma()).order.count({
      where: { status: { in: [OrderStatus.DRAFT, OrderStatus.SENT] } },
    });
  },

  /**
   * A waiter's orders in the given statuses. Never the whole history: the
   * caller names the statuses (the waiter apps poll this for DRAFT and SENT).
   */
  async listByWaiter(waiterId: string, statuses: OrderStatus[], tx?: Tx) {
    return (tx ?? getPrisma()).order.findMany({
      where: { waiterId, status: { in: statuses } },
      include: LIST_INCLUDE,
      orderBy: { createdAt: 'desc' },
    });
  },

  /** One waiter's orders of one status, bucketed to one trading day. */
  async listByWaiterStatusAndDateRange(waiterId: string, status: OrderStatus, from: Date, to: Date, tx?: Tx) {
    return (tx ?? getPrisma()).order.findMany({
      where: { waiterId, ...statusOnDayWhere(status, from, to) },
      include: LIST_INCLUDE,
      orderBy: { createdAt: 'desc' },
    });
  },

  async listByStatus(status: OrderStatus, tx?: Tx) {
    return (tx ?? getPrisma()).order.findMany({
      where: status === OrderStatus.CANCELED ? { status, AND: [NOT_AUTO_CANCELED] } : { status },
      include: LIST_INCLUDE,
      orderBy: { createdAt: 'desc' },
    });
  },

  async listByDateRange(from: Date, to: Date, tx?: Tx) {
    // Half-open [from, to). Caller is expected to pass Tashkent-anchored
    // bounds (see services/order.service.list).
    return (tx ?? getPrisma()).order.findMany({
      where: {
        createdAt: {
          gte: from,
          lt: to,
        },
      },
      include: LIST_INCLUDE,
      orderBy: { createdAt: 'desc' },
    });
  },

  /**
   * One status, bucketed to one Tashkent day.
   *
   * Buckets by the lifecycle timestamp that *produced* the status, not by
   * `createdAt` — an order opened before midnight and closed after it belongs
   * to the day it was closed, which is the day its money landed and the day
   * every finance report already counts it in. `schema.prisma` sets each of
   * these exactly once for that reason.
   */
  async listByStatusAndDateRange(status: OrderStatus, from: Date, to: Date, tx?: Tx) {
    return (tx ?? getPrisma()).order.findMany({
      where: statusOnDayWhere(status, from, to),
      include: LIST_INCLUDE,
      orderBy: { createdAt: 'desc' },
    });
  },

  async applyTotals(
    id: string,
    totals: {
      subtotalSnapshot: Prisma.Decimal | string | number | null;
      discountAmountSnapshot: Prisma.Decimal | string | number | null;
      discountReason?: string | null;
      serviceChargeSnapshot: Prisma.Decimal | string | number | null;
      totalSnapshot: Prisma.Decimal | string | number | null;
    },
    tx?: Tx,
  ) {
    return (tx ?? getPrisma()).order.update({
      where: { id },
      data: totals,
    });
  },

  async setApproval(
    id: string,
    approverId: string,
    tx?: Tx,
  ) {
    return (tx ?? getPrisma()).order.update({
      where: { id },
      data: {
        approvedAt: new Date(),
        approvedBy: {
          connect: {
            id: approverId,
          },
        },
      },
    });
  },

  /**
   * Atomic DRAFT → SENT transition that also stamps `sentAt`. Returns the
   * updated order or null if the row wasn't in DRAFT (lost race).
   */
  async setSent(id: string, sentAt = new Date(), tx?: Tx) {
    const client = tx ?? getPrisma();
    const result = await client.order.updateMany({
      where: { id, status: OrderStatus.DRAFT },
      data: { status: OrderStatus.SENT, sentAt },
    });
    if (result.count === 0) return null;
    return client.order.findUnique({ where: { id }, include: LIST_INCLUDE });
  },

  /**
   * SENT → CLOSED as one conditional statement — the first write of a confirm,
   * so a second confirm or a racing cancel finds the order no longer SENT and
   * writes nothing (PRD 14 G1). False when the order has left SENT.
   */
  async closeIfSent(id: string, closedAt: Date, tx: Tx): Promise<boolean> {
    const result = await tx.order.updateMany({
      where: { id, status: OrderStatus.SENT },
      data: { status: OrderStatus.CLOSED, closedAt },
    });
    return result.count === 1;
  },

  /**
   * → CANCELED, only from one of `from`, as one conditional statement
   * (PRD 14 G1). False when the order has left those states meanwhile.
   */
  async cancelIfIn(id: string, from: OrderStatus[], reason: string, tx: Tx): Promise<boolean> {
    const result = await tx.order.updateMany({
      where: { id, status: { in: from } },
      data: { status: OrderStatus.CANCELED, canceledAt: new Date(), cancelReason: reason },
    });
    return result.count === 1;
  },

  /**
   * The first write of a line edit: touches the order only while it is DRAFT or
   * SENT, so an edit and a confirm or cancel cannot both win (PRD 14 §2). The
   * status the edit runs under, or null when the order has left DRAFT/SENT.
   */
  async holdIfOpen(id: string, tx: Tx): Promise<OrderStatus | null> {
    const held = await tx.order.updateMany({
      where: { id, status: { in: [OrderStatus.DRAFT, OrderStatus.SENT] } },
      data: { updatedAt: new Date() },
    });
    if (held.count !== 1) return null;
    const row = await tx.order.findUnique({ where: { id }, select: { status: true } });
    return row?.status ?? null;
  },

  /** Ids of drafts created before `cutoff`, oldest first; the scheduler cancels them. */
  async listStaleDraftIds(cutoff: Date, tx?: Tx): Promise<string[]> {
    const rows = await (tx ?? getPrisma()).order.findMany({
      where: { status: OrderStatus.DRAFT, createdAt: { lt: cutoff } },
      orderBy: { createdAt: 'asc' },
      select: { id: true },
    });
    return rows.map((row) => row.id);
  },

  async setTransfer(id: string, newTableId: string | null, tx?: Tx) {
    return (tx ?? getPrisma()).order.update({
      where: { id },
      data: {
        table: newTableId
          ? {
              connect: { id: newTableId },
            }
          : {
              disconnect: true,
            },
      },
    });
  },
};
