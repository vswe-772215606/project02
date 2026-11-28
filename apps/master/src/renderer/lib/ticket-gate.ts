/**
 * Why TASDIQLASH is disabled, in the operator's words, or null when nothing
 * but the balance holds it (the Yetmayapti or Ortiqcha line is shown on its own). A discount needs a
 * reason (money rules D3) and a nasiya needs a debtor; the server refuses
 * both, so the ticket says so before the tap.
 */
export function confirmBlocker(ticket: {
  discount: number;
  discountReason: string;
  needsDebtor: boolean;
}): string | null {
  if (ticket.discount > 0 && ticket.discountReason.trim() === '') return 'Chegirma sababini yozing';
  if (ticket.needsDebtor) return 'Qarzdorni tanlang';
  return null;
}

/**
 * The foot line while the legs do not add up to To'lanadi. `due - paid` is the figure the ticket always showed (as
 * "Farq"); it is now called by what it means: `Yetmayapti` while the legs are short, `Ortiqcha` while they are over
 * (the same two numbers, the larger one first). Null when they balance.
 */
export function balanceLine(due: number, paid: number): { label: 'Yetmayapti' | 'Ortiqcha'; amount: number } | null {
  if (paid < due) return { label: 'Yetmayapti', amount: due - paid };
  if (paid > due) return { label: 'Ortiqcha', amount: paid - due };
  return null;
}

export type AmountSlot = { kind: 'discount' } | { kind: 'payment'; index: number } | { kind: 'received' };

/**
 * The amount field after `current` when Enter is pressed in one, in the order the rows stand on the ticket: Chegirma,
 * then each leg, a Naqd leg with money followed by its Olindi row. Null after the last one (the caller then moves focus
 * to TASDIQLASH), or when `current` is no longer on the ticket (its leg was removed).
 */
export function nextAmountSlot(current: AmountSlot, legs: ReadonlyArray<{ method: string; amount: number }>): AmountSlot | null {
  const order: AmountSlot[] = [{ kind: 'discount' }];
  legs.forEach((leg, index) => {
    order.push({ kind: 'payment', index });
    if (leg.method === 'CASH' && leg.amount > 0) order.push({ kind: 'received' });
  });
  const at = order.findIndex((slot) => slot.kind === current.kind && (slot.kind !== 'payment' || (current.kind === 'payment' && slot.index === current.index)));
  return at === -1 ? null : (order[at + 1] ?? null);
}
