/**
 * The tan narx a dish had before the count-based stock (the legacy `unitCostSnapshot` column).
 *
 * Nothing books it any more, but it is a figure somebody typed for this dish. The "tan narxsiz"
 * to-do list offers it as the starting value, so the admin confirms most dishes instead of
 * typing every one. It is only an offer: nothing is saved until the admin presses save.
 *
 * Not offered when it is missing, zero, not whole so'm, or above the dish's price: a cost above
 * the price is more likely a stale figure than a dish sold at a loss.
 */
export function previousCostOffer(legacyCost: string | null, price: string): string | null {
  if (legacyCost === null) return null;
  const cost = Number(legacyCost);
  const sells = Number(price);
  if (!Number.isInteger(cost) || cost <= 0) return null;
  if (!Number.isFinite(sells) || cost > sells) return null;
  return String(cost);
}
