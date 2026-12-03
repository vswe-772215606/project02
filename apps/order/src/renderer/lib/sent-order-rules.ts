/**
 * What the waiter may take off an order, as the till rules it.
 *
 * Once an order is SENT, cancelling it, removing a line and lowering a quantity
 * are done at the till, unless the owner has switched that on for waiters. The
 * till enforces this itself (403); this module only keeps a dead button off the
 * screen. The rule is read from `GET /api/me/rules`. An older till has no such
 * route, and it allowed all of it, so a failed or odd answer means "allowed".
 */
export type OrderRules = { canChangeSentOrders: boolean };

export const DEFAULT_ORDER_RULES: OrderRules = { canChangeSentOrders: true };

export const SENT_NEEDS_TILL_HINT = "Yuborilgan buyurtmani o'zgartirish uchun kassaga murojaat qiling";
/** The same, for a place with room for a few words only. */
export const SENT_NEEDS_TILL_SHORT = "Yuborilgan: o'zgartirish faqat kassada";

export function rulesFromResponse(body: unknown): OrderRules {
  if (typeof body !== 'object' || body === null) return DEFAULT_ORDER_RULES;
  const value = (body as { canChangeSentOrders?: unknown }).canChangeSentOrders;
  return typeof value === 'boolean' ? { canChangeSentOrders: value } : DEFAULT_ORDER_RULES;
}

/** Cancel the order, remove a line, lower a quantity: offered or not. Adding is never restricted. */
export function mayTakeOff(status: string, rules: OrderRules): boolean {
  if (status === 'DRAFT') return true;
  if (status === 'SENT') return rules.canChangeSentOrders;
  return false;
}
