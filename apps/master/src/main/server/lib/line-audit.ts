import { formatUZS } from './format';

export type LineChange = { itemName: string; unitPrice: number; quantityBefore: number; quantityAfter: number };

/** The audit metadata for one line change on a sent bill: who is the row's actor; this is what and how much. */
export function lineChangeAudit(change: LineChange) {
  const amountChange = (change.quantityAfter - change.quantityBefore) * change.unitPrice;
  const sign = amountChange > 0 ? '+' : '';
  return {
    ...change,
    amountChange,
    summary: `${change.itemName}: ${change.quantityBefore} → ${change.quantityAfter} ta, ${sign}${formatUZS(amountChange)} so'm`,
  };
}
