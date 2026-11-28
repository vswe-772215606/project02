export type CashChange =
  | { kind: 'none' }
  | { kind: 'change'; amount: number }
  | { kind: 'short'; amount: number };

/**
 * Qaytim = Olindi − Naqd (money rules D20): what the admin hands back from the
 * cash the customer gave. Display only — never sent, stored or printed, and it
 * never blocks Tasdiqlash. Counted against the Naqd leg alone, so a mixed bill
 * gives change only on its cash part.
 */
export function cashChange(received: number, cash: number): CashChange {
  // No Naqd to pay, or nothing typed: there is no change to give.
  if (received <= 0 || cash <= 0) return { kind: 'none' };
  const difference = received - cash;
  return difference >= 0
    ? { kind: 'change', amount: difference }
    : { kind: 'short', amount: -difference };
}
