/**
 * Money rules D4: a food dish needs a tan narx (cost price).
 *
 * Most dishes in the live database have none, and they must keep trading. So the rule is about the
 * edit, not the dish: a dish without a tan narx can still be sold, counted, restocked and switched
 * active or inactive; any other edit (or a new dish) is refused until a tan narx is entered.
 */
export function missingRequiredCost(p: {
  kind: 'FOOD' | 'SERVICE';
  costPrice: string | null;
  changed: string[];
}): boolean {
  if (p.kind !== 'FOOD' || p.costPrice !== null) return false;
  return p.changed.some((key) => key !== 'isActive');
}
