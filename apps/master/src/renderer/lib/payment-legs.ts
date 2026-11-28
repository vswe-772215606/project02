import type { PaymentMethod } from '@/api/orders';

export type Leg = { method: PaymentMethod; amount: number };

/**
 * One leg is the balancing leg: it always holds whatever the other legs do
 * not cover. Adding a method moves the entire outstanding amount into the new
 * leg; editing any other leg makes the balancing leg absorb the difference.
 *
 * This is what the operator asked for — "when other type is added
 * automatically subtract the typed amount from total". The previous behaviour
 * seeded every added leg at 0 while the bill was already fully covered by
 * cash, which made an all-card sale roughly eighteen taps and left a
 * mis-tapped nasiya leg impossible to remove.
 */
function rebalance(legs: Leg[], due: number, balancingIndex: number): Leg[] {
  const others = legs.reduce(
    (sum, leg, index) => (index === balancingIndex ? sum : sum + leg.amount),
    0,
  );
  return legs.map((leg, index) =>
    index === balancingIndex ? { ...leg, amount: Math.max(due - others, 0) } : leg,
  );
}

export function addLeg(
  legs: Leg[],
  method: PaymentMethod,
  due: number,
  balancingIndex: number,
): Leg[] {
  const others = legs.reduce(
    (sum, leg, index) => (index === balancingIndex ? sum : sum + leg.amount),
    0,
  );
  const outstanding = Math.max(due - others, 0);
  const zeroed = legs.map((leg, index) =>
    index === balancingIndex ? { ...leg, amount: 0 } : leg,
  );
  return [...zeroed, { method, amount: outstanding }];
}

export function setLegAmount(
  legs: Leg[],
  index: number,
  amount: number,
  due: number,
  balancingIndex: number,
): Leg[] {
  const updated = legs.map((leg, i) => (i === index ? { ...leg, amount } : leg));
  if (index === balancingIndex) return updated;
  return rebalance(updated, due, balancingIndex);
}

export function removeLeg(
  legs: Leg[],
  index: number,
  due: number,
  balancingIndex: number,
): Leg[] {
  if (legs.length <= 1) return legs;
  const kept = legs.filter((_, i) => i !== index);
  const nextBalancing = index < balancingIndex ? balancingIndex - 1 : balancingIndex;
  return rebalance(kept, due, Math.min(nextBalancing, kept.length - 1));
}

/**
 * The wire payload for `POST /api/orders/:id/confirm`.
 *
 * A DEBT leg still at 0 so'm is not a payment — it is a debtor slot the
 * operator backed out of (a mis-tapped `+ Nasiya`, or one typed back down to
 * zero) — so it is dropped here rather than sent: a Nasiya leg of 0 makes the
 * server refuse the whole confirm with VALIDATION, with or without a debtor
 * (PRD 14 G3). CASH and CARD are kept regardless of amount: a
 * zero-due ticket (a 100% food discount meeting a zero service charge) still
 * needs at least one payment row for the server's `payments.min(1)`, and only
 * DEBT carries the debtor-required constraint that makes a zero amount
 * meaningless.
 */
export function toPayments(legs: Leg[]): Array<{ method: PaymentMethod; amount: number }> {
  return legs
    .filter((leg) => leg.method !== 'DEBT' || leg.amount > 0)
    .map((leg) => ({ method: leg.method, amount: leg.amount }));
}

/**
 * Fit the legs to a new `due` — what the ticket does when a discount is typed
 * or changed. A rise goes onto the balancing leg. A fall comes off the
 * balancing leg first; what it cannot absorb comes off the other legs, newest
 * first. Before this, a discount typed after `+ Karta` or `+ Nasiya` left those
 * legs at the old total: the bill read overpaid and TASDIQLASH stayed disabled
 * with nothing to say why (Money Map issue 16).
 *
 * Returns `legs` itself when no amount moves, or when `balancingIndex` is not a leg.
 */
export function fitLegsToDue(legs: Leg[], due: number, balancingIndex: number): Leg[] {
  if (balancingIndex < 0 || balancingIndex >= legs.length) return legs;
  const others = legs.reduce(
    (sum, leg, index) => (index === balancingIndex ? sum : sum + leg.amount),
    0,
  );
  const amounts = legs.map((leg, index) =>
    index === balancingIndex ? Math.max(due - others, 0) : leg.amount,
  );
  let excess = Math.max(others - due, 0);
  for (let index = amounts.length - 1; index >= 0 && excess > 0; index -= 1) {
    if (index === balancingIndex) continue;
    const amount = amounts[index] ?? 0;
    const cut = Math.min(amount, excess);
    amounts[index] = amount - cut;
    excess -= cut;
  }
  if (amounts.every((amount, index) => amount === legs[index]?.amount)) return legs;
  return legs.map((leg, index) => ({ ...leg, amount: amounts[index] ?? leg.amount }));
}
