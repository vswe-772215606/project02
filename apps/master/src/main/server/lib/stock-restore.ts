/**
 * How many of `portions` leaving a line go back to stock (money rules D26).
 * The latest Sanoq counted `countedQty` of the line's portions; those are
 * gone from the count already and never return. The rest came out of the
 * counted stock and do, newest first.
 */
export function restoreSplit(line: { quantity: number; countedQty: number }, portions: number) {
  const removed = Math.min(Math.max(portions, 0), line.quantity);
  const restorable = Math.max(line.quantity - line.countedQty, 0);
  return {
    toStock: Math.min(removed, restorable),
    countedQtyAfter: Math.min(line.countedQty, line.quantity - removed),
  };
}
