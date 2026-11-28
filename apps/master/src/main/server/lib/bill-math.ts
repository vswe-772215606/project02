import { Errors } from './errors';

/**
 * The reason kept with a discount (money rules D3): a discount is free-form and
 * uncapped, so the reason is the only control on it. Required, trimmed, when the
 * discount actually given is above 0; null when nothing was taken off, whatever
 * the client sent.
 */
export function discountReasonFor(
  discountGiven: number,
  reason: string | null | undefined,
): string | null {
  if (discountGiven <= 0) return null;
  const trimmed = reason?.trim() ?? '';
  if (!trimmed) {
    throw Errors.Validation('Chegirma sababini yozing');
  }
  return trimmed;
}

export type BillLine = {
  kind: 'FOOD' | 'SERVICE';
  unitPrice: number;
  quantity: number;
  isCanceled: boolean;
};

/**
 * The bill (money-model §3, money rules D3):
 *
 *   subtotal = Σ qty × price over FOOD lines   Xizmat haqi is the waiter's pay, never discounted
 *   discount = min(typed, subtotal)            no cap: the "Maksimal" setting is gone
 *   total    = subtotal − discount + Xizmat haqi
 *
 * A discount larger than the food stops at the food, so a fully comped meal
 * still owes Xizmat haqi (money-model D1).
 */
export function billTotals(lines: BillLine[], typedDiscount: number | null | undefined) {
  const active = lines.filter((line) => !line.isCanceled);
  const sum = (kind: BillLine['kind']) =>
    active
      .filter((line) => line.kind === kind)
      .reduce((total, line) => total + line.unitPrice * line.quantity, 0);

  const subtotal = sum('FOOD');
  const serviceCharge = sum('SERVICE');
  const typed = typedDiscount ?? 0;
  if (typed < 0) {
    throw Errors.Validation("Chegirma manfiy bo'lishi mumkin emas");
  }
  const discountAmount = Math.min(typed, subtotal);

  return { subtotal, discountAmount, serviceCharge, total: subtotal - discountAmount + serviceCharge };
}
