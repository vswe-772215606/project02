import { OrderStatus } from '@prisma/client';

/**
 * What a waiter's own order list returns.
 *
 * Both waiter apps poll `GET /api/orders?mine=true` every 10–15 seconds and keep
 * only the DRAFT and SENT rows. The list used to be the waiter's whole history
 * with its lines — thousands of orders on a till that has traded for months,
 * built in the master's main process on every poll. An old app sends no status
 * and already discards everything that is not open, so answering with the open
 * orders gives it the same screen.
 */
export type WaiterListScope =
  | { kind: 'open'; statuses: OrderStatus[] }
  | { kind: 'day'; status: OrderStatus; at: Date };

const OPEN_STATUSES: OrderStatus[] = [OrderStatus.DRAFT, OrderStatus.SENT];

/**
 * No status means the open orders. A finished status (CLOSED, CANCELED) is never
 * unbounded: it is that status on the trading day of `date`, today when no date
 * was sent.
 */
export function waiterListScope(
  status: OrderStatus | undefined,
  date: Date | undefined,
  now: Date = new Date(),
): WaiterListScope {
  if (!status) {
    return { kind: 'open', statuses: OPEN_STATUSES };
  }
  if (OPEN_STATUSES.includes(status)) {
    return { kind: 'open', statuses: [status] };
  }
  return { kind: 'day', status, at: date ?? now };
}
