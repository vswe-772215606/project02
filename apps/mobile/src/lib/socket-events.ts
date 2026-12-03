/**
 * The master's socket events are notifications only: each one names what
 * changed and the app refetches it over REST. This table is the whole contract
 * with `apps/master/src/main/server` — an event that is not emitted there to
 * the `all` room or to `waiter:{id}` has no place here.
 */
export type QueryKey = readonly string[];

const ORDERS: QueryKey = ['orders'];
const TABLES: QueryKey = ['tables'];
const MENU: QueryKey = ['menu'];
// Sets are part of the menu but cached under their own key here.
const COMBOS: QueryKey = ['combos'];
// What the waiter may do to a sent order (`lib/sent-order-rules.ts`). No event
// announces a change, so it is refetched whenever the socket comes back.
const RULES: QueryKey = ['rules'];

export const SOCKET_INVALIDATIONS = {
  'order:updated': [ORDERS, TABLES],
  'order:canceled': [ORDERS, TABLES],
  'order:closed': [ORDERS, TABLES],
  'order:transferred': [ORDERS, TABLES],
  'menu:changed': [MENU, COMBOS],
  'menu:itemAvailability': [MENU],
} as const satisfies Record<string, readonly QueryKey[]>;

export type InvalidatingSocketEvent = keyof typeof SOCKET_INVALIDATIONS;

export const INVALIDATING_SOCKET_EVENTS = Object.keys(SOCKET_INVALIDATIONS) as InvalidatingSocketEvent[];

/** Events may have been missed while the socket was down, so a reconnect refetches everything they cover. */
export const RECONNECT_INVALIDATIONS: readonly QueryKey[] = [ORDERS, TABLES, MENU, COMBOS, RULES];

/** The text of a `server:shutdown` notice, or null when the payload carries none. */
export function shutdownNotice(payload: unknown): string | null {
  if (typeof payload !== 'object' || payload === null) return null;
  const message = (payload as { message?: unknown }).message;
  if (typeof message !== 'string') return null;
  const text = message.trim();
  return text === '' ? null : text;
}
