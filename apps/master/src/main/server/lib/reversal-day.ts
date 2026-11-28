/**
 * The one same-trading-day rule for expense reversals (money rules D17).
 *
 * A REVERSAL row gives money back only on the trading day its ORIGINAL was paid out: the cash
 * left on that day, so a later day's Chiqim does not drop. `originalDay` is the trading day of
 * the original expense, or undefined when the original is not among the rows being summed
 * (an earlier range, a missing link). Daily, monthly and the range all ask this, so a word is
 * one number on every surface.
 */
export function reversalOffsetsCashOut(originalDay: string | undefined, reversalDay: string): boolean {
  return originalDay !== undefined && originalDay === reversalDay;
}
