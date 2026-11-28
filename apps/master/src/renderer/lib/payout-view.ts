import { formatMoney } from './format';

/**
 * The write-off and payout lines of Kunlik moliya (money rules D14, D16). Every amount is read from
 * the ledger's `lines`; the totals only add up the rows that are listed, so the block reads as shown.
 */

export type WriteOffLine = { kind: 'NASIYA' | 'AVANS'; id: string; name: string; reason: string; amount: string; writtenOffAt: string; writtenOffByName: string | null };
export type PayoutLine = { id: string; waiterId: string; waiterName: string; amount: string; note: string | null; paidAt: string };

export function writeOffLine(row: Pick<WriteOffLine, 'kind' | 'name' | 'reason'>): string {
  return `${row.kind === 'NASIYA' ? 'Nasiya' : 'Avans'}: ${row.name} — ${row.reason}`;
}

export function payoutLine(row: Pick<PayoutLine, 'waiterName' | 'note'>): string {
  return `${row.waiterName}${row.note ? ` — ${row.note}` : ''}`;
}

/** A payout amount: cash taken back takes the real minus sign (U+2212). */
export function payoutAmountText(amount: string): string {
  const value = Number(amount);
  return value < 0 ? `−${formatMoney(-value)}` : formatMoney(value);
}

export const writeOffsTotal = (rows: Array<Pick<WriteOffLine, 'amount'>>): number => rows.reduce((sum, r) => sum + Number(r.amount), 0);
export const payoutsTotal = (rows: Array<Pick<PayoutLine, 'amount'>>): number => rows.reduce((sum, r) => sum + Number(r.amount), 0);
