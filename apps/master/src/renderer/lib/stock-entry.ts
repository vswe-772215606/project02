/**
 * What the Ombor panel's keypad holds, and when it may be saved.
 *
 * Two saves went wrong here. A Keldi that had just been saved stayed on the
 * screen with its digits, so a second tap recorded the arrival and its expense
 * again. And Sanoq started at a 0 that could be saved at once: the panel moves
 * to the next uncounted dish after a save, so a double tap counted that dish as
 * 0 and took it off sale. Both come down to one rule, kept here: a save needs
 * something the operator typed for this dish.
 */

export type StockVerb = 'count' | 'restock';

/** Which number the keypad is driving while in Keldi mode. */
export type RestockField = 'qty' | 'paid';

export type StockDraft = {
  /** Sanoq. `null` is "nothing typed yet"; a typed 0 is a count of zero. */
  counted: number | null;
  /** Keldi: how many arrived. */
  qty: number;
  /** Keldi: what was paid, in so'm. 0 is "not entered". */
  paid: number;
  field: RestockField;
};

/** A new dish, a new mode, or the entry after a saved Keldi. */
export const FRESH_STOCK_DRAFT: StockDraft = { counted: null, qty: 0, paid: 0, field: 'qty' };

export type StockSavePayload =
  | { verb: 'count'; countedQty: number }
  | { verb: 'restock'; qty: number; paidUzs: number | null; setCostFromPaid: boolean };

/** One pad key applied to a number that starts at 0 (Keldi's two fields). */
export function amountKey(current: number, key: string): number {
  if (key === 'backspace') return Math.floor(current / 10);
  if (key === '000') return current * 1000;
  if (!/^\d$/.test(key)) return current;
  return current * 10 + Number(key);
}

/**
 * One pad key applied to the count. Only a digit starts a count: `000` and
 * backspace on an empty count leave it empty, and backspace over the last digit
 * empties it again, so "0" on the screen always means the operator typed it.
 */
export function countKey(current: number | null, key: string): number | null {
  if (key === 'backspace') return current === null || current < 10 ? null : Math.floor(current / 10);
  if (current === null) return /^\d$/.test(key) ? Number(key) : null;
  return amountKey(current, key);
}

/** The draft after one pad key, in the mode the panel is in. */
export function pressStockKey(verb: StockVerb, draft: StockDraft, key: string): StockDraft {
  if (verb === 'count') return { ...draft, counted: countKey(draft.counted, key) };
  return draft.field === 'qty'
    ? { ...draft, qty: amountKey(draft.qty, key) }
    : { ...draft, paid: amountKey(draft.paid, key) };
}

/**
 * What a save would send, or `null` when there is nothing to save: a Sanoq
 * nobody typed, or a Keldi of no portions.
 */
export function stockSavePayload(
  verb: StockVerb,
  draft: StockDraft,
  updateCost: boolean,
): StockSavePayload | null {
  if (verb === 'count') {
    return draft.counted === null ? null : { verb: 'count', countedQty: draft.counted };
  }
  if (draft.qty <= 0) return null;
  return {
    verb: 'restock',
    qty: draft.qty,
    paidUzs: draft.paid > 0 ? draft.paid : null,
    setCostFromPaid: draft.paid > 0 && updateCost,
  };
}

export function canSaveStock(verb: StockVerb, draft: StockDraft): boolean {
  return stockSavePayload(verb, draft, false) !== null;
}
