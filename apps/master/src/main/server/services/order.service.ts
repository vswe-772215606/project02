import crypto from 'crypto';
import { MenuItemKind, OrderStatus, PaymentMethod, Prisma, UserRole } from '@prisma/client';
import { toClientLine } from '../lib/client-order-line';
import { discountReasonFor } from '../lib/bill-math';
import { comboPrice } from '../lib/combo-price';
import { lineChangeAudit, type LineChange } from '../lib/line-audit';
import { AppError, Errors } from '../lib/errors';
import { deferAfterCommit, deferEmit, flushAfterCommit, flushDeferredEmits, withEmitContext } from '../lib/socket-events';
import { alertService } from './alert.service';
import { getPrisma } from '../lib/prisma';
import { menuRepo } from '../repositories/menu.repo';
import { orderLineRepo } from '../repositories/orderLine.repo';
import { orderRepo } from '../repositories/order.repo';
import { paymentRepo } from '../repositories/payment.repo';
import { tableRepo } from '../repositories/table.repo';
import { tradingDayRangeAt } from '../lib/time';
import { hasAutoCancelPrefix, isEmptyDraftCancel, STALE_DRAFT_REASON } from '../lib/stale-draft';
import { waiterListScope } from '../lib/order-list-scope';
import { SENT_NEEDS_ADMIN_MESSAGE, sentChangeNeedsAdmin, WAITER_SENT_EDITS_KEY } from '../lib/sent-order-rule';
import { settingsService } from './settings.service';
import { auditService } from './audit.service';
import { billingService } from './billing.service';
import { debtService } from './debt.service';
import { printService } from './print.service';
import { stockService } from './stock.service';

type Tx = Prisma.TransactionClient;
type RequestingUser = {
  id: string;
  role: UserRole;
};

type OrderWithDetails = NonNullable<Awaited<ReturnType<typeof orderRepo.findByIdWithDetails>>>;

const ACTIVE_ORDER_STATUSES = [OrderStatus.DRAFT, OrderStatus.SENT] as const;

export { STALE_DRAFT_REASON };

function decimalToInt(value: Prisma.Decimal | string | number | null | undefined): number {
  if (value === null || value === undefined) {
    return 0;
  }
  if (value instanceof Prisma.Decimal) {
    return value.toNumber();
  }
  if (typeof value === 'number') {
    return value;
  }
  return new Prisma.Decimal(value).toNumber();
}

/**
 * Maps a Prisma Order (with possible relations) to a DTO for the frontend.
 * Adds virtual fields: orderNumber, totalAmount.
 */
function mapToDto(order: any) {
  if (!order) return null;

  const totalSnapshot = order.totalSnapshot ? decimalToInt(order.totalSnapshot) : 0;

  // Calculate totalAmount for active orders that don't have a snapshot yet.
  // SERVICE lines are already part of order.lines, so summing all non-cancelled
  // lines correctly produces (food + xizmat haqi) — no setting lookup needed.
  let totalAmount = totalSnapshot;
  if (!order.totalSnapshot && order.lines) {
    totalAmount = order.lines
      .filter((l: any) => !l.isCanceled)
      .reduce((sum: number, l: any) => sum + decimalToInt(l.unitPriceSnapshot) * l.quantity, 0);
  }

  // Active line count. Three components render `{order.itemCount} pozitsiya`
  // — the queue row, the confirm ticket header and the table panel — and the
  // field was never on the wire, so all three printed " · pozitsiya" with a
  // blank where the number goes. The renderer's Order type declares it as
  // required, which is why TypeScript never caught it.
  const itemCount = Array.isArray(order.lines)
    ? order.lines.filter((line: any) => !line.isCanceled).length
    : 0;

  return {
    ...order,
    orderNumber: order.id.slice(-6).toUpperCase(),
    tableName: order.table?.name ?? null,
    itemCount,
    totalAmount,
    subtotalSnapshot: order.subtotalSnapshot ? decimalToInt(order.subtotalSnapshot) : null,
    discountAmountSnapshot: order.discountAmountSnapshot ? decimalToInt(order.discountAmountSnapshot) : null,
    serviceChargeSnapshot: order.serviceChargeSnapshot ? decimalToInt(order.serviceChargeSnapshot) : null,
    totalSnapshot: order.totalSnapshot ? decimalToInt(order.totalSnapshot) : null,
    // Every role gets the same line: no food cost, no dish row (money rules
    // D18; Money Map issue 32). Waiters read this payload.
    lines: order.lines?.map((l: any) => toClientLine(l, decimalToInt(l.unitPriceSnapshot))),
    debt: order.debt
      ? {
          id: order.debt.id,
          debtorName: order.debt.debtorName,
          originalAmount: decimalToInt(order.debt.originalAmount),
          remainingAmount: decimalToInt(order.debt.remainingAmount),
          status: order.debt.status,
        }
      : null,
  };
}

async function completeEmitContext<T>(fn: () => Promise<T>): Promise<T> {
  return withEmitContext(async () => {
    const result = await fn();
    await flushDeferredEmits();
    await flushAfterCommit();
    return result;
  });
}

function ensureWaiterOwns(order: { waiterId: string }, waiterId: string): void {
  if (order.waiterId !== waiterId) {
    throw Errors.Forbidden('Forbidden');
  }
}

function ensureReadable(order: { waiterId: string }, requestingUser: RequestingUser): void {
  if (requestingUser.role === UserRole.WAITER && order.waiterId !== requestingUser.id) {
    throw Errors.Forbidden('Forbidden');
  }
}

async function getOrderOrThrow(orderId: string, tx?: Tx): Promise<OrderWithDetails> {
  const order = await orderRepo.findByIdWithDetails(orderId, tx);
  if (!order) {
    throw Errors.NotFound('Order');
  }
  return order;
}

/** Holds the order for a line edit, or answers why it cannot be edited. */
async function holdOpenOrder(orderId: string, tx: Tx): Promise<OrderStatus> {
  const status = await orderRepo.holdIfOpen(orderId, tx);
  if (status) return status;
  const current = await orderRepo.findById(orderId, tx);
  throw Errors.OrderNotOpen(current?.status ?? 'UNKNOWN');
}

/**
 * Taking something off a SENT bill — cancelling it, removing a line, cutting a
 * quantity — is the admin's unless the owner has switched it on for waiters
 * (sent-order-rule.ts). `status` is the one the change is made from: the held
 * status inside a line edit's transaction, the claimed status for a cancel.
 */
function ensureMayChangeSent(user: RequestingUser, status: OrderStatus): void {
  const needsAdmin = sentChangeNeedsAdmin({
    role: user.role,
    status,
    waiterSentEdits: settingsService.getBool(WAITER_SENT_EDITS_KEY),
  });
  if (needsAdmin) throw Errors.Forbidden(SENT_NEEDS_ADMIN_MESSAGE);
}

type LineAuditAction = 'ORDER_LINE_ADDED' | 'ORDER_LINE_CHANGED' | 'ORDER_LINE_REMOVED';

/** D8: on a SENT bill every line change is recorded; a waiter composing a DRAFT is not. */
async function auditSentLineChange(
  heldStatus: OrderStatus,
  orderId: string,
  lineId: string | null,
  actorUserId: string,
  action: LineAuditAction,
  change: LineChange,
  tx: Tx,
) {
  if (heldStatus !== OrderStatus.SENT) return;
  await auditService.log({
    userId: actorUserId,
    action,
    entityType: 'Order',
    entityId: orderId,
    metadata: { orderId, lineId, ...lineChangeAudit(change) },
  }, tx);
}

/**
 * Restore ingredient stock for a single line on cancel.
 *
 * Qoida: DRAFT yoki SENT buyurtmadagi qator bekor qilinsa, ingredientlar
 * omborga qaytariladi — DRAFT va SENT ikkalasida ham.
 */
async function maybeRestoreLineStock(
  line: { id: string; menuItemId: string | null; quantity: number; isCanceled: boolean },
  _order: { status: OrderStatus },
  actorUserId: string,
  tx: Tx,
) {
  if (line.isCanceled) return;
  if (!line.menuItemId) return;
  await stockService.restore(
    { id: line.id, menuItemId: line.menuItemId, actorUserId },
    line.quantity,
    tx,
  );
}

export const orderService = {
  async list(input: {
    requestingUser: RequestingUser;
    status?: OrderStatus;
    mine?: boolean;
    date?: Date;
  }) {
    let orders;
    if (input.requestingUser.role === UserRole.WAITER || input.mine) {
      // Never the waiter's whole history: the open orders, or one finished
      // status on one trading day (lib/order-list-scope.ts).
      const scope = waiterListScope(input.status, input.date);
      if (scope.kind === 'open') {
        orders = await orderRepo.listByWaiter(input.requestingUser.id, scope.statuses);
      } else {
        const { start, end } = tradingDayRangeAt(scope.at);
        orders = await orderRepo.listByWaiterStatusAndDateRange(input.requestingUser.id, scope.status, start, end);
      }
    } else if (input.status && input.date) {
      // Both filters apply together. This branch did not exist: `status` was
      // tested before `date` and won, so a request for one day's closed
      // orders silently returned every closed order ever recorded —
      // `date=1999-01-01` and `date=today` gave byte-identical results. The
      // Buyurtmalar history tab is that request, so it was labelled as a day
      // and was in fact unbounded, unpaginated history.
      const { start, end } = tradingDayRangeAt(input.date);
      orders = await orderRepo.listByStatusAndDateRange(input.status, start, end);
    } else if (input.status) {
      orders = await orderRepo.listByStatus(input.status);
    } else if (input.date) {
      // Bucket by Tashkent calendar day, regardless of server TZ.
      const { start, end } = tradingDayRangeAt(input.date);
      orders = await orderRepo.listByDateRange(start, end);
    } else {
      orders = await orderRepo.listActive();
    }

    return orders.map(mapToDto);
  },

  async createDraft(input: {
    waiterId: string;
    orderType: 'DINE_IN' | 'TAKEAWAY';
    tableId?: string | null;
  }) {
    if (input.orderType === 'DINE_IN' && !input.tableId) {
      throw Errors.Validation('DINE_IN orders require a table');
    }

    if (input.orderType === 'TAKEAWAY' && input.tableId) {
      throw Errors.Validation('TAKEAWAY orders cannot have a table');
    }

    if (input.tableId) {
      const table = await tableRepo.findById(input.tableId);
      if (!table || !table.isActive) {
        throw Errors.NotFound('Table');
      }
    }

    const tableId = input.tableId ?? null;
    try {
      // One open order per table. The database no longer enforces it (the
      // partial unique index was lost when a migration rebuilt Order), so the
      // check and the insert share one transaction: on the single SQLite
      // connection no other request can run between them.
      const order = await getPrisma().$transaction(async (tx) => {
        if (tableId && await tableRepo.findActiveOrderId(tableId, tx)) {
          throw Errors.TableBusy();
        }
        return orderRepo.create({
          orderType: input.orderType,
          status: OrderStatus.DRAFT,
          waiter: {
            connect: { id: input.waiterId },
          },
          table: tableId
            ? {
                connect: { id: tableId },
              }
            : undefined,
        }, tx);
      });
      return mapToDto(order);
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw Errors.TableBusy();
      }
      throw error;
    }
  },

  async getById(orderId: string, requestingUser: RequestingUser) {
    const order = await getOrderOrThrow(orderId);
    ensureReadable(order, requestingUser);
    return mapToDto(order);
  },

  async addLine(input: {
    orderId: string;
    requestingUser: RequestingUser;
    menuItemId: string;
    quantity: number;
    notes?: string;
  }) {
    return completeEmitContext(async () => {
      const order = await getOrderOrThrow(input.orderId);
      ensureReadable(order, input.requestingUser);

      // Auth mirrors updateLineQuantity / cancelLine: waiter owns OR
      // admin/owner can edit any active order.
      const isWaiter = input.requestingUser.role === UserRole.WAITER;
      const isAdminish = input.requestingUser.role === UserRole.ADMIN
        || input.requestingUser.role === UserRole.OWNER;
      const waiterAllowed = isWaiter && order.waiterId === input.requestingUser.id;
      if (!waiterAllowed && !isAdminish) {
        throw Errors.Forbidden('Forbidden');
      }

      if (order.status !== OrderStatus.DRAFT && order.status !== OrderStatus.SENT) {
        throw Errors.OrderNotOpen(order.status);
      }

      const item = await menuRepo.findItemById(input.menuItemId);
      if (!item || !item.isActive) {
        throw Errors.NotFound('Menu item');
      }
      // The admin's "mavjud emas" switch. A phone holding a stale menu still
      // shows the dish, so the server is where the switch is enforced.
      if (!item.isAvailable) {
        throw Errors.ItemUnavailable(item.name);
      }

      const isService = item.kind === MenuItemKind.SERVICE;
      const actorUserId = input.requestingUser.id;

      // 30s timeout: FIFO peel across many batches × many ingredients can
      // exceed the 5s default under SQLite (e.g. selling 10 portions of a
      // dish whose ingredient has 3 stacked batches). 30s is well under any
      // realistic user-facing latency cap; the txn either completes fast or
      // the consume code has a bug worth surfacing.
      return getPrisma().$transaction(async (tx) => {
        const heldStatus = await holdOpenOrder(order.id, tx);
        // A repeat add merges only into a plain line (not part of a set) at the
        // dish's current price. After a price change it is a new line at the new
        // price, so the bill charges what the menu says now (money rules §4, 35).
        const candidates = await tx.orderLine.findMany({
          where: { orderId: input.orderId, menuItemId: input.menuItemId, isCanceled: false, comboGroupId: null },
          orderBy: { createdAt: 'asc' },
        });
        // ...and with the same note: an add that carries a note must not lose
        // it inside a line that has another note, or none.
        const wantedNote = input.notes?.trim() ?? '';
        const existingMergeable = candidates.find((line) => (
          line.unitPriceSnapshot.equals(item.price) && (line.notes?.trim() ?? '') === wantedNote
        )) ?? null;

        const line = existingMergeable
          ? await orderLineRepo.updateQuantity(
              existingMergeable.id,
              existingMergeable.quantity + input.quantity,
              tx,
            )
          : await orderLineRepo.create(
              {
                order: { connect: { id: input.orderId } },
                menuItem: { connect: { id: input.menuItemId } },
                nameSnapshot: item.name,
                unitPriceSnapshot: item.price,
                quantity: input.quantity,
                notes: input.notes,
              },
              tx,
            );

        if (!isService) {
          await stockService.consume(
            { id: line.id, menuItemId: input.menuItemId, actorUserId },
            input.quantity,
            tx,
          );
        }

        await auditSentLineChange(heldStatus, order.id, line.id, actorUserId, 'ORDER_LINE_ADDED', {
          itemName: item.name,
          unitPrice: item.price.toNumber(),
          quantityBefore: existingMergeable?.quantity ?? 0,
          quantityAfter: line.quantity,
        }, tx);

        deferEmit('admin', 'order:updated', { orderId: order.id });
        deferEmit(`waiter:${order.waiterId}`, 'order:updated', { orderId: order.id });

        // The waiter's own response carries no food cost either (issue 32).
        return toClientLine({ ...line, menuItem: { kind: item.kind } }, decimalToInt(line.unitPriceSnapshot));
      }, { timeout: 30_000 });
    });
  },

  async addCombo(input: {
    orderId: string;
    requestingUser: RequestingUser;
    comboId: string;
  }) {
    return completeEmitContext(async () => {
      const order = await getOrderOrThrow(input.orderId);
      ensureReadable(order, input.requestingUser);

      const isWaiter = input.requestingUser.role === UserRole.WAITER;
      const isAdminish = input.requestingUser.role === UserRole.ADMIN
        || input.requestingUser.role === UserRole.OWNER;
      const waiterAllowed = isWaiter && order.waiterId === input.requestingUser.id;
      if (!waiterAllowed && !isAdminish) {
        throw Errors.Forbidden('Forbidden');
      }

      if (order.status !== OrderStatus.DRAFT && order.status !== OrderStatus.SENT) {
        throw Errors.OrderNotOpen(order.status);
      }

      const combo = await menuRepo.findComboById(input.comboId);
      if (!combo || !combo.isActive) {
        throw Errors.NotFound('Combo');
      }
      // A set is sold only when every dish in it is (see addLine).
      const unavailable = combo.components.find((component) => !component.menuItem.isAvailable);
      if (unavailable) {
        throw Errors.ItemUnavailable(unavailable.menuItem.name);
      }

      const actorUserId = input.requestingUser.id;

      return getPrisma().$transaction(async (tx) => {
        const heldStatus = await holdOpenOrder(order.id, tx);
        const comboGroupId = crypto.randomUUID();
        const lines = [];
        for (const component of combo.components) {
          const line = await orderLineRepo.create({
            order: { connect: { id: input.orderId } },
            menuItem: { connect: { id: component.menuItemId } },
            comboGroupId: comboGroupId,
            comboNameSnapshot: combo.name,
            nameSnapshot: component.menuItem.name,
            unitPriceSnapshot: component.menuItem.price,
            quantity: component.quantity,
          }, tx);
          await stockService.consume(
            { id: line.id, menuItemId: component.menuItemId, actorUserId },
            component.quantity,
            tx,
          );
          lines.push(toClientLine({ ...line, menuItem: { kind: component.menuItem.kind } }, decimalToInt(line.unitPriceSnapshot)));
        }

        await auditSentLineChange(heldStatus, order.id, null, actorUserId, 'ORDER_LINE_ADDED', {
          itemName: combo.name,
          unitPrice: comboPrice(combo.components),
          quantityBefore: 0,
          quantityAfter: 1,
        }, tx);

        deferEmit('admin', 'order:updated', { orderId: order.id });
        deferEmit(`waiter:${order.waiterId}`, 'order:updated', { orderId: order.id });

        return lines;
      }, { timeout: 30_000 });
    });
  },

  async updateLineQuantity(input: {
    orderId: string;
    requestingUser: RequestingUser;
    lineId: string;
    quantity: number;
  }) {
    return completeEmitContext(async () => {
      const order = await getOrderOrThrow(input.orderId);
      ensureReadable(order, input.requestingUser);

      // Auth: waiter must own; admin/owner can edit any active order.
      // Mirrors cancelLine — admin needs full control over sent orders too.
      const isWaiter = input.requestingUser.role === UserRole.WAITER;
      const isAdminish = input.requestingUser.role === UserRole.ADMIN
        || input.requestingUser.role === UserRole.OWNER;
      const waiterAllowed = isWaiter && order.waiterId === input.requestingUser.id;
      if (!waiterAllowed && !isAdminish) {
        throw Errors.Forbidden('Forbidden');
      }

      const line = await orderLineRepo.findById(input.lineId);
      if (!line || line.orderId !== order.id || line.isCanceled) {
        throw Errors.NotFound('OrderLine');
      }
      if (order.status !== OrderStatus.DRAFT && order.status !== OrderStatus.SENT) {
        throw Errors.OrderNotOpen(order.status);
      }
      if (input.quantity < 1) {
        throw Errors.Business('INVALID_QUANTITY', 'Quantity must be at least 1');
      }

      const actorUserId = input.requestingUser.id;

      return getPrisma().$transaction(async (tx) => {
        const heldStatus = await holdOpenOrder(order.id, tx);
        // The line as it is now, not as it was read before the transaction.
        const live = await orderLineRepo.findById(input.lineId, tx);
        if (!live || live.orderId !== order.id || live.isCanceled) throw Errors.LineNotLive();
        const delta = input.quantity - live.quantity;
        // Fewer portions on a sent bill is a removal; more is an addition and is always allowed.
        if (delta < 0) ensureMayChangeSent(input.requestingUser, heldStatus);
        if (delta > 0 && live.menuItemId) {
          await stockService.consume(
            { id: live.id, menuItemId: live.menuItemId, actorUserId },
            delta,
            tx,
          );
        } else if (delta < 0 && live.menuItemId) {
          // Miqdor kamaytirilsa, kamaytirilgan ulush omborga qaytadi.
          // DRAFT va SENT ikkalasiga ham amal qiladi — maybeRestoreLineStock
          // bilan bir xil mantiq.
          await stockService.restore(
            { id: live.id, menuItemId: live.menuItemId, actorUserId },
            Math.abs(delta),
            tx,
          );
        }

        const updated = await orderLineRepo.updateQuantity(live.id, input.quantity, tx);
        await auditSentLineChange(heldStatus, order.id, live.id, actorUserId, 'ORDER_LINE_CHANGED', {
          itemName: live.nameSnapshot,
          unitPrice: live.unitPriceSnapshot.toNumber(),
          quantityBefore: live.quantity,
          quantityAfter: input.quantity,
        }, tx);

        deferEmit('admin', 'order:updated', { orderId: order.id });
        deferEmit(`waiter:${order.waiterId}`, 'order:updated', { orderId: order.id });

        const kind = order.lines.find((l) => l.id === line.id)?.menuItem.kind;
        return toClientLine({ ...updated, menuItem: kind ? { kind } : null }, decimalToInt(updated.unitPriceSnapshot));
      }, { timeout: 30_000 });
    });
  },

  async editLineNote(input: {
    orderId: string;
    waiterId: string;
    lineId: string;
    notes: string;
  }) {
    return completeEmitContext(async () => {
      const order = await getOrderOrThrow(input.orderId);
      ensureWaiterOwns(order, input.waiterId);

      const line = await orderLineRepo.findById(input.lineId);
      if (!line || line.orderId !== order.id) {
        throw Errors.NotFound('OrderLine');
      }

      // Notes can be edited any time before the order is closed or canceled.
      if (order.status !== OrderStatus.DRAFT && order.status !== OrderStatus.SENT) {
        throw Errors.IllegalStateTransition(order.status, 'EDIT_NOTE');
      }

      const updatedLine = await orderLineRepo.updateNote(input.lineId, input.notes);

      deferEmit('admin', 'order:updated', { orderId: order.id });
      deferEmit(`waiter:${input.waiterId}`, 'order:updated', { orderId: order.id });

      const kind = order.lines.find((l) => l.id === input.lineId)?.menuItem.kind;
      return toClientLine({ ...updatedLine, menuItem: kind ? { kind } : null }, decimalToInt(updatedLine.unitPriceSnapshot));
    });
  },

  async cancelLine(input: {
    orderId: string;
    requestingUser: RequestingUser;
    lineId: string;
    reason?: string;
  }) {
    return completeEmitContext(async () => {
      const order = await getOrderOrThrow(input.orderId);
      ensureReadable(order, input.requestingUser);

      if (order.status !== OrderStatus.DRAFT && order.status !== OrderStatus.SENT) {
        throw Errors.OrderNotOpen(order.status);
      }

      const line = order.lines.find((l) => l.id === input.lineId);
      if (!line) {
        throw Errors.NotFound('Order line');
      }

      // Role rules:
      //   WAITER       → o'z buyurtmasi: DRAFT; SENT faqat egasi ruxsat bergan bo'lsa
      //                  (ensureMayChangeSent, tranzaksiya ichida).
      //   ADMIN/OWNER  → DRAFT yoki SENT.
      // Bekor qilinganda ingredient omborga qaytariladi
      // (maybeRestoreLineStock — DRAFT va SENT ikkalasi uchun).
      const isWaiter = input.requestingUser.role === UserRole.WAITER;
      const isAdminish = input.requestingUser.role === UserRole.ADMIN
        || input.requestingUser.role === UserRole.OWNER;

      const waiterAllowed = isWaiter
        && order.waiterId === input.requestingUser.id;

      const adminAllowed = isAdminish;

      if (!waiterAllowed && !adminAllowed) {
        throw Errors.Forbidden('Forbidden');
      }

      return getPrisma().$transaction(async (tx) => {
        const heldStatus = await holdOpenOrder(order.id, tx);
        ensureMayChangeSent(input.requestingUser, heldStatus);
        const live = await orderLineRepo.findById(input.lineId, tx);
        if (!live || live.orderId !== order.id || live.isCanceled) throw Errors.LineNotLive();
        if (!(await orderLineRepo.cancelIfLive(live.id, input.reason ?? '', tx))) throw Errors.LineNotLive();
        await maybeRestoreLineStock(live, order, input.requestingUser.id, tx);
        await auditSentLineChange(heldStatus, order.id, live.id, input.requestingUser.id, 'ORDER_LINE_REMOVED', {
          itemName: live.nameSnapshot,
          unitPrice: live.unitPriceSnapshot.toNumber(),
          quantityBefore: live.quantity,
          quantityAfter: 0,
        }, tx);
        const updated = await orderLineRepo.findById(live.id, tx);
        if (!updated) throw Errors.NotFound('Order line');

        deferEmit('admin', 'order:updated', { orderId: order.id });
        deferEmit(`waiter:${order.waiterId}`, 'order:updated', { orderId: order.id });

        return toClientLine({ ...updated, menuItem: { kind: line.menuItem.kind } }, decimalToInt(updated.unitPriceSnapshot));
      });
    });
  },

  async send(input: { orderId: string; waiterId: string }) {
    return completeEmitContext(async () => {
      return getPrisma().$transaction(async (tx) => {
        const order = await getOrderOrThrow(input.orderId, tx);
        ensureWaiterOwns(order, input.waiterId);

        if (order.status === OrderStatus.SENT) {
          // Idempotent: already sent, return as-is.
          return mapToDto(order);
        }

        if (order.status !== OrderStatus.DRAFT) {
          throw Errors.IllegalStateTransition(order.status, OrderStatus.SENT);
        }

        const activeLines = order.lines.filter((line) => !line.isCanceled);
        if (activeLines.length === 0) {
          throw Errors.Validation('Order has no lines');
        }

        const updated = await orderRepo.setSent(order.id, new Date(), tx);
        if (!updated) {
          throw Errors.IllegalStateTransition(OrderStatus.DRAFT, OrderStatus.SENT);
        }

        deferEmit('admin', 'order:updated', { orderId: order.id });
        deferEmit(`waiter:${input.waiterId}`, 'order:updated', { orderId: order.id });

        return mapToDto(updated);
      });
    });
  },

  async transfer(input: {
    orderId: string;
    requestingUser: RequestingUser;
    newTableId: string;
  }) {
    return completeEmitContext(async () => {
      const order = await getOrderOrThrow(input.orderId);
      ensureReadable(order, input.requestingUser);

      const waiterAllowed = input.requestingUser.role === UserRole.WAITER && order.waiterId === input.requestingUser.id;
      const adminAllowed = input.requestingUser.role === UserRole.ADMIN
        || input.requestingUser.role === UserRole.OWNER;
      if (!waiterAllowed && !adminAllowed) {
        throw Errors.Forbidden('Forbidden');
      }

      if (![...ACTIVE_ORDER_STATUSES].includes(order.status as typeof ACTIVE_ORDER_STATUSES[number])) {
        throw Errors.IllegalStateTransition(order.status, 'TRANSFER');
      }

      const newTable = await tableRepo.findById(input.newTableId);
      if (!newTable || !newTable.isActive) {
        throw Errors.NotFound('Table');
      }

      try {
        return await getPrisma().$transaction(async (tx) => {
          // Checked inside the transaction, so two moves to one free table
          // cannot both pass (see createDraft).
          const existingOrderId = await tableRepo.findActiveOrderId(input.newTableId, tx);
          if (existingOrderId && existingOrderId !== order.id) {
            throw Errors.TableBusy();
          }
          const updated = await orderRepo.setTransfer(order.id, input.newTableId, tx);
          await auditService.log({
            userId: input.requestingUser.id,
            action: 'TABLE_TRANSFERRED',
            entityType: 'Order',
            entityId: order.id,
            metadata: {
              fromTableId: order.tableId,
              toTableId: input.newTableId,
            },
          }, tx);

          deferEmit('admin', 'order:transferred', {
            orderId: order.id,
            fromTableId: order.tableId,
            toTableId: input.newTableId,
          });
          deferEmit(`waiter:${order.waiterId}`, 'order:transferred', {
            orderId: order.id,
            fromTableId: order.tableId,
            toTableId: input.newTableId,
          });

          return mapToDto(updated);
        });
      } catch (error) {
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
          throw Errors.TableBusy();
        }
        throw error;
      }
    });
  },

  async cancelOrder(input: {
    orderId: string;
    requestingUser: RequestingUser;
    reason: string;
  }) {
    // The cleanup's own wording is reserved: reports leave such cancels out of
    // every cancelled count (D27), so a typed reason must not be able to pass as one.
    if (hasAutoCancelPrefix(input.reason.trim())) {
      throw Errors.Validation('Bu sabab tizim uchun band — boshqa sabab yozing');
    }
    return completeEmitContext(async () => {
      const order = await getOrderOrThrow(input.orderId);
      ensureReadable(order, input.requestingUser);

      const isWaiter = input.requestingUser.role === UserRole.WAITER;
      const isAdminish = input.requestingUser.role === UserRole.ADMIN
        || input.requestingUser.role === UserRole.OWNER;

      // Ofitsiant o'z DRAFT buyurtmasini bekor qila oladi; SENT buyurtmani
      // faqat egasi ruxsat bergan bo'lsa (pastdagi ensureMayChangeSent).
      // Ingredient ombori DRAFT va SENT ikkalasida ham qaytariladi
      // (maybeRestoreLineStock).
      const waiterAllowed = isWaiter
        && order.waiterId === input.requestingUser.id
        && (order.status === OrderStatus.DRAFT || order.status === OrderStatus.SENT);

      const adminAllowed = isAdminish
        && (order.status === OrderStatus.DRAFT || order.status === OrderStatus.SENT);

      if (!waiterAllowed && !adminAllowed) {
        throw Errors.Forbidden('Forbidden');
      }
      // Checked against the status the claim below is made from: a draft sent
      // between this read and the claim is not claimed, so it is not cancelled.
      ensureMayChangeSent(input.requestingUser, order.status);

      return getPrisma().$transaction(async (tx) => {
        // Claim the order first: if a confirm closed it meanwhile, the confirm
        // stands and this cancel writes nothing (PRD 14 G1). The claim is from
        // the status the checks above ran against, so the permission decision
        // and the audit's fromStatus describe the transition actually made.
        const claimed = await orderRepo.cancelIfIn(
          order.id,
          [order.status],
          input.reason,
          tx,
        );
        if (!claimed) {
          const current = await orderRepo.findById(order.id, tx);
          throw Errors.OrderNotOpen(current?.status ?? order.status);
        }

        // Bekor qilish: DRAFT yoki SENT — barcha faol qatorlardagi ingredient
        // omborga qaytariladi.
        // The lines are re-read here, inside the transaction and after the claim,
        // not taken from the read before it: a line added since was never
        // restored, and one cancelled since would be restored twice, because
        // maybeRestoreLineStock trusts the isCanceled it is handed.
        const freshOrder = await getOrderOrThrow(order.id, tx);

        // A waiter app cancels a draft on the way out when its cached copy has
        // no dishes. If a dish reached the server meanwhile, the app was wrong:
        // refuse, and the throw rolls the claim above back.
        if (isEmptyDraftCancel(input.reason) && freshOrder.lines.some((line) => !line.isCanceled)) {
          throw Errors.Conflict("Buyurtmada taom bor — u bo'sh emas, bekor qilinmadi");
        }

        for (const line of freshOrder.lines) {
          await maybeRestoreLineStock(line, freshOrder, input.requestingUser.id, tx);
        }

        await auditService.log({
          userId: input.requestingUser.id,
          action: 'ORDER_CANCELED',
          entityType: 'Order',
          entityId: order.id,
          metadata: {
            orderId: order.id,
            reason: input.reason,
            fromStatus: order.status,
          },
        }, tx);

        deferEmit('admin', 'order:canceled', { orderId: order.id });
        deferEmit(`waiter:${order.waiterId}`, 'order:canceled', { orderId: order.id });

        return mapToDto(await orderRepo.findById(order.id, tx));
      });
    });
  },

  /**
   * The scheduler's cancel for a draft left unsent for 12 hours: the same effect
   * as a person cancelling it — the portions of every live line come back
   * through stockService.restore and the order stays as a CANCELED record.
   * AuditLog needs a user, so the actor is the draft's own waiter and the audit
   * metadata says `automatic: true` (PRD 14 G4). False when the draft was sent
   * or cancelled meanwhile.
   */
  async cancelStaleDraft(orderId: string): Promise<boolean> {
    return completeEmitContext(async () => {
      const order = await getOrderOrThrow(orderId);
      if (order.status !== OrderStatus.DRAFT) return false;

      return getPrisma().$transaction(async (tx) => {
        if (!(await orderRepo.cancelIfIn(order.id, [OrderStatus.DRAFT], STALE_DRAFT_REASON, tx))) {
          return false;
        }

        // The lines are re-read here, inside the transaction and after the claim,
        // as cancelOrder does: a line added since the read above was never
        // restored, and one cancelled since would be restored twice.
        const freshOrder = await getOrderOrThrow(order.id, tx);
        for (const line of freshOrder.lines) {
          await maybeRestoreLineStock(line, freshOrder, order.waiterId, tx);
        }

        await auditService.log({
          userId: order.waiterId,
          action: 'ORDER_CANCELED',
          entityType: 'Order',
          entityId: order.id,
          metadata: {
            orderId: order.id,
            reason: STALE_DRAFT_REASON,
            fromStatus: OrderStatus.DRAFT,
            automatic: true,
          },
        }, tx);

        deferEmit('admin', 'order:canceled', { orderId: order.id });
        deferEmit(`waiter:${order.waiterId}`, 'order:canceled', { orderId: order.id });

        return true;
      });
    });
  },

  /**
   * Combined "Tasdiqlash + To'lov" — the only path from SENT to CLOSED.
   *
   * One transaction: claim SENT → CLOSED → snapshot totals → insert payments
   * (and the debt, if any) → audit ORDER_CONFIRMED. After the commit, in this
   * order: order:closed goes out, the bill prints, the owner alerts fire.
   *
   * A failed print leaves the sale CLOSED and paid; the result says
   * `billPrinted: false` and the admin reprints (PRD 14 G6).
   */
  async confirm(input: {
    orderId: string;
    // The typed discount in so'm, entered at confirm time.
    discountAmount?: number | null;
    discountReason?: string | null;
    payments: Array<{ method: PaymentMethod; amount: number | string; reference?: string }>;
    requestingUser: RequestingUser;
    debt?: {
      debtorName: string;
      debtorPhone?: string;
      note?: string;
    };
  }) {
    // Not completeEmitContext: that flushes the emits and the alerts together,
    // and confirm has to put the print between them (see below).
    return withEmitContext(async () => {
      const order = await getOrderOrThrow(input.orderId);
      if (order.status !== OrderStatus.SENT) {
        throw Errors.OrderNotOpen(order.status);
      }

      // One debtor per bill: a second Nasiya leg would be stored as a payment
      // but never become a debt (PRD 14 G3).
      const debtLegs = input.payments.filter((payment) => payment.method === PaymentMethod.DEBT);
      if (debtLegs.length > 1) {
        throw Errors.Validation("Bitta hisobda faqat bitta nasiya qatori bo'lishi mumkin");
      }
      const debtPayment = debtLegs[0];
      // A Nasiya leg of 0 would open a debt of 0 that can never be repaid. The
      // ticket already drops such a leg before it sends (renderer/lib/payment-legs.ts).
      if (debtPayment && decimalToInt(debtPayment.amount) <= 0) {
        throw Errors.Validation("Nasiya summasi 0 dan katta bo'lishi kerak");
      }
      if (debtPayment && !input.debt?.debtorName?.trim()) {
        throw Errors.DebtMetadataRequired();
      }

      // A fast path only: it refuses a plainly wrong body before the write lock is
      // taken. The totals that are charged are computed again inside the
      // transaction, after the claim (PRD 14 §10).
      const quickTotals = await billingService.computeTotals(order, {
        discountAmount: input.discountAmount ?? null,
      });

      // A discount is never given without a reason (money rules D3). Checked
      // against the discount actually given — the typed amount clamped to the
      // food — so a discount on a service-only bill needs none.
      discountReasonFor(quickTotals.discountAmount.toNumber(), input.discountReason);

      const totalPaid = input.payments.reduce((sum, p) => sum + decimalToInt(p.amount), 0);
      const quickDue = quickTotals.total.toNumber();
      if (totalPaid !== quickDue) {
        throw Errors.PaymentMismatch(totalPaid, quickDue);
      }

      const closedOrder = await getPrisma().$transaction(async (tx) => {
        const closedAt = new Date();

        // Claim the bill before writing anything else. A second confirm — another
        // station, a double tap, a retry after a timeout — or a racing cancel
        // finds it no longer SENT here and writes nothing (PRD 14 G1).
        if (!(await orderRepo.closeIfSent(order.id, closedAt, tx))) {
          const current = await orderRepo.findById(order.id, tx);
          throw Errors.OrderNotOpen(current?.status ?? order.status);
        }

        await orderRepo.setApproval(order.id, input.requestingUser.id, tx);

        // The bill as it stands now, after the claim: a line added or removed since
        // the read above is in it. The totals and the payment check are decided
        // here; the ones above were only a fast path (PRD 14 §10). setApproval ran
        // first, so approvedBy is on this read too.
        const current = await getOrderOrThrow(order.id, tx);
        const totals = await billingService.computeTotals(current, {
          discountAmount: input.discountAmount ?? null,
        });
        // Again on the final totals: a line removed in between can clamp the
        // discount to 0, and what is stored must be what was given.
        const discountReason = discountReasonFor(totals.discountAmount.toNumber(), input.discountReason);
        const totalDue = totals.total.toNumber();
        if (totalPaid !== totalDue) {
          // Throwing rolls the claim back: the bill stays SENT and nothing is charged.
          throw Errors.PaymentMismatch(totalPaid, totalDue);
        }

        await orderRepo.applyTotals(order.id, {
          subtotalSnapshot: totals.subtotal,
          discountAmountSnapshot: totals.discountAmount,
          serviceChargeSnapshot: totals.serviceCharge,
          totalSnapshot: totals.total,
          discountReason,
        }, tx);

        await paymentRepo.createMany(order.id, input.payments, tx);

        if (debtPayment && input.debt) {
          await debtService.createFromClosedOrder({
            orderId: order.id,
            amount: debtPayment.amount,
            debtorName: input.debt.debtorName,
            debtorPhone: input.debt.debtorPhone,
            note: input.debt.note,
            actorUserId: input.requestingUser.id,
            openedAt: closedAt,
          }, tx);
        }

        await auditService.log({
          userId: input.requestingUser.id,
          action: 'ORDER_CONFIRMED',
          entityType: 'Order',
          entityId: order.id,
          metadata: {
            orderId: order.id,
            discountAmount: totals.discountAmount.toNumber(),
            discountReason,
            total: totalDue,
            paymentMethods: input.payments.map((p) => p.method),
          },
        }, tx);

        deferEmit('admin', 'order:closed', { orderId: order.id });
        deferEmit(`waiter:${order.waiterId}`, 'order:closed', { orderId: order.id });

        // Owner alerts — queued here, fired last: after the commit, the emits
        // and the print. A large discount and/or a nasiya sale are the two
        // confirm-time events worth pushing immediately.
        // Re-read once more: the receipt prints from it (it holds the snapshots and
        // payments written above).
        const closed = await getOrderOrThrow(order.id, tx);
        const orderNumber = order.id.slice(-6).toUpperCase();
        deferAfterCommit(() =>
          alertService.largeDiscount({
            orderNumber,
            discount: totals.discountAmount.toNumber(),
            total: totalDue,
            waiterName: current.waiter?.fullName ?? null,
            reason: discountReason,
            givenBy: current.approvedBy?.fullName ?? null,
          }),
        );
        if (debtPayment && input.debt) {
          const debtorName = input.debt.debtorName;
          const debtAmount = debtPayment.amount;
          deferAfterCommit(() =>
            alertService.debtSale({ orderNumber, debtorName, amount: debtAmount }),
          );
        }

        return closed;
      }, { timeout: 30_000, maxWait: 10_000 });

      // The sale is committed; what follows is ordered on purpose. A transaction
      // that throws never gets here, so nothing is emitted, printed or alerted
      // for a sale that did not commit.
      //
      // 1. Other screens hear about it at once, before any slow step.
      await flushDeferredEmits();

      // 2. The bill prints (PRD 14 G6): it never holds SQLite's write lock, and
      //    a failed print never undoes a paid bill. With a printer chosen,
      //    printBill records the attempt as a PrintJob; either way the result
      //    says billPrinted: false and the admin reprints.
      let printError: string | null = null;
      let printErrorCode: string | null = null;
      try {
        await printService.printBill(closedOrder);
      } catch (error) {
        printError = error instanceof Error ? error.message : 'Chek chop etilmadi';
        printErrorCode = error instanceof AppError ? error.code : null;
      }

      // 3. The owner alerts go last: each awaits a Telegram call with no
      //    timeout, so an unreachable Telegram must hold neither the screens
      //    nor the customer's slip.
      await flushAfterCommit();

      return { ...mapToDto(closedOrder), billPrinted: printError === null, printError, printErrorCode };
    });
  },

  async reprintBill(input: { orderId: string; requestingUserId: string; reason?: string }) {
    const order = await getOrderOrThrow(input.orderId);
    if (order.status !== OrderStatus.CLOSED) {
      throw Errors.IllegalStateTransition(order.status, 'REPRINT_BILL');
    }

    const job = await printService.reprintBill(order, input.requestingUserId);
    await auditService.log({
      userId: input.requestingUserId,
      action: 'RECEIPT_REPRINTED',
      entityType: 'Order',
      entityId: order.id,
      metadata: {
        orderId: order.id,
        reason: input.reason ?? null,
      },
    });
    return job;
  },
};

