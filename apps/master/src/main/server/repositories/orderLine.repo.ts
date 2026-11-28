import { OrderStatus, Prisma } from '@prisma/client';
import { getPrisma } from '../lib/prisma';

type Tx = Prisma.TransactionClient;

export const orderLineRepo = {
  async create(data: Prisma.OrderLineCreateInput, tx?: Tx) {
    return (tx ?? getPrisma()).orderLine.create({ data });
  },

  async findById(id: string, tx?: Tx) {
    return (tx ?? getPrisma()).orderLine.findUnique({ where: { id } });
  },

  async findByOrderId(orderId: string, tx?: Tx) {
    return (tx ?? getPrisma()).orderLine.findMany({
      where: { orderId },
      orderBy: { createdAt: 'asc' },
    });
  },

  async updateNote(id: string, notes: string | null, tx?: Tx) {
    return (tx ?? getPrisma()).orderLine.update({
      where: { id },
      data: { notes },
    });
  },

  async updateQuantity(id: string, quantity: number, tx?: Tx) {
    return (tx ?? getPrisma()).orderLine.update({
      where: { id },
      data: { quantity },
    });
  },

  /**
   * A Sanoq counted what was on the shelf, so every portion an open order held
   * is already out of that count (D26). Returns how many portions that was.
   */
  async settleOpenLinesForCount(menuItemId: string, tx: Tx): Promise<number> {
    const open = await tx.orderLine.findMany({
      where: { menuItemId, isCanceled: false, order: { status: { in: [OrderStatus.DRAFT, OrderStatus.SENT] } } },
      select: { id: true, quantity: true },
    });
    for (const line of open) {
      await tx.orderLine.update({ where: { id: line.id }, data: { countedQty: line.quantity } });
    }
    return open.reduce((sum, line) => sum + line.quantity, 0);
  },

  /** Marks a live line cancelled, as one conditional statement. False when it already was. */
  async cancelIfLive(id: string, reason: string, tx: Tx): Promise<boolean> {
    const result = await tx.orderLine.updateMany({
      where: { id, isCanceled: false },
      data: { isCanceled: true, canceledAt: new Date(), canceledReason: reason },
    });
    return result.count === 1;
  },
};
