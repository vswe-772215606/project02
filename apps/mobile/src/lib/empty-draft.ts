/**
 * Leaving an order screen cancels the draft if nothing was put on it, so empty
 * drafts do not pile up and hold a table. The cancel takes the whole order
 * with it, so it may only go out when the app KNOWS the draft is empty:
 * adding a dish does not put the line into the cached order, it only marks the
 * cache out of date, and a waiter who taps a dish and goes straight back would
 * otherwise cancel the order the dish was just added to.
 */
type DraftLike = {
  status: string;
  lines: ReadonlyArray<{ isCanceled: boolean }>;
};

export type EmptyDraftInput = {
  /** The freshest cached order, or undefined when none has loaded. */
  order: DraftLike | undefined;
  /** Mutations still on their way to the server (`queryClient.isMutating()`). */
  mutationsInFlight: number;
  /** The order is being refetched right now. */
  orderFetching: boolean;
  /** The cached order was marked out of date (after an add, an edit or a socket event) and not refetched since. */
  orderInvalidated: boolean;
};

export function shouldAutoCancelEmptyDraft(input: EmptyDraftInput): boolean {
  const { order } = input;
  if (!order) return false;
  // A dish may be on its way in, or already in and not yet read back.
  if (input.mutationsInFlight > 0) return false;
  if (input.orderFetching || input.orderInvalidated) return false;
  if (order.status !== 'DRAFT') return false;
  return !order.lines.some((line) => !line.isCanceled);
}
