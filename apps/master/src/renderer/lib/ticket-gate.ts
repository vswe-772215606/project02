/**
 * Why TASDIQLASH is disabled, in the operator's words, or null when nothing
 * but the balance holds it (Farq is shown on its own). A discount needs a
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
