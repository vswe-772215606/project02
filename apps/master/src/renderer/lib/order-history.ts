import type { Order } from '@/api/orders';

export type OrderStatus = Order['status'];

/**
 * The status tabs of Buyurtmalar, in the order they are drawn. Yuborilgan
 * stays first: it is the tab the screen opens on.
 *
 * Qoralama is here because a draft the waiter walked away from keeps its table
 * "Band" until somebody cancels it, and ADMIN and OWNER are allowed to. Without
 * the tab they could not find it.
 */
export const ORDER_TABS: OrderStatus[] = ['SENT', 'DRAFT', 'CLOSED', 'CANCELED'];

export const ORDER_TAB_LABELS: Record<OrderStatus, string> = {
  DRAFT: 'Qoralama',
  SENT: 'Yuborilgan',
  CLOSED: 'Yopilgan',
  CANCELED: 'Bekor qilingan',
};

/** A draft or a sent order: still on its table, not yet paid or cancelled. */
export function isOpenOrder(status: OrderStatus): boolean {
  return status === 'DRAFT' || status === 'SENT';
}

/**
 * The trading day a tab's list asks the server for, or `undefined` for every
 * order of that status. Open orders are live state and few, and an open order
 * from before today is exactly the one that must be seen, so they are never
 * scoped. Closed and cancelled orders only grow, so they are scoped to the day.
 */
export function orderTabDate(status: OrderStatus, today: string): string | undefined {
  return isOpenOrder(status) ? undefined : today;
}

/**
 * Whether Buyurtmalar offers "Bekor qilish". The server lets ADMIN and OWNER
 * cancel a DRAFT as well as a SENT order; a closed or cancelled one is final.
 */
export function canCancelOrder(status: OrderStatus): boolean {
  return isOpenOrder(status);
}

/**
 * What the cancel dialog says when the server refuses. An order another
 * station closed or cancelled first is the usual cause: the server answers it
 * with Uzbek text as ILLEGAL_STATE, or, when the permission check sees the
 * finished status first, with a bare English "Forbidden", which is never shown.
 */
export function cancelErrorMessage(error: { code?: string; message?: string }): string {
  if (error.code === 'FORBIDDEN') {
    return "Bu buyurtmani bekor qilib bo'lmaydi: u yopilgan yoki bekor qilingan bo'lishi mumkin. Ro'yxatni tekshiring.";
  }
  if (error.code === 'NOT_FOUND') return 'Buyurtma topilmadi';
  if (error.code === 'VALIDATION') return 'Bekor qilish sababini yozing';
  return error.message || "Buyurtmani bekor qilib bo'lmadi";
}
