/**
 * What undoing a paid Keldi does to the dish (money rules §4 (19)).
 * The delivered portions come back off the count unless a Sanoq was taken after
 * the Keldi (the count already says what is on the shelf, as D26 rules for line
 * cancels), and never below 0. The tan narx goes back to what it was only if the
 * Keldi set it and nobody has changed it since (by hand, or by a later Keldi that set it, even to the same price).
 * Both cost strings are Decimal#toString() of stored values, so the same stored
 * value always gives the same string.
 */
export function keldiUndoPlan(p: {
  qty: number;
  stockNow: number | null;
  countedSince: boolean;
  costNow: string | null;
  unitCost: string | null;
  costSet: boolean;
  costBefore: string | null;
  laterCostSet: boolean;
}): { stockAfter: number | null; stockTakenBack: number; restoreCost: boolean; costAfter: string | null } {
  const stockTakenBack = p.stockNow === null || p.countedSince ? 0 : Math.min(p.qty, Math.max(p.stockNow, 0));
  const stockAfter = p.stockNow === null ? null : p.stockNow - stockTakenBack;
  const restoreCost = p.costSet && p.unitCost !== null && p.costNow === p.unitCost && !p.laterCostSet;
  return { stockAfter, stockTakenBack, restoreCost, costAfter: restoreCost ? p.costBefore : p.costNow };
}
