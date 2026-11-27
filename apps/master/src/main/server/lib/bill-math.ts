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
