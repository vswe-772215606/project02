import type { KeypadKey } from '@/components/blocks';
import { formatMoney } from '@/lib/format';
import { parseSom } from '@/lib/som-input';
import { isCurrentTradingMonth } from '@/lib/trading-day';

/** Pure decisions behind Maoshlar (money rules D16, D25), kept out of the components so they are tested. */

const MONTHS = [
  'Yanvar', 'Fevral', 'Mart', 'Aprel', 'May', 'Iyun',
  'Iyul', 'Avgust', 'Sentabr', 'Oktabr', 'Noyabr', 'Dekabr',
];

/** "2026-10" moved by `delta` months. */
export function shiftMonth(month: string, delta: number): string {
  const [year, mm] = month.split('-').map(Number) as [number, number];
  const index = year * 12 + (mm - 1) + delta;
  const y = Math.floor(index / 12);
  return `${y}-${String((index % 12) + 1).padStart(2, '0')}`;
}

/** "2026-10" → "Oktabr 2026". */
export function monthLabel(month: string): string {
  const [year, mm] = month.split('-').map(Number) as [number, number];
  return `${MONTHS[mm - 1]} ${year}`;
}

/**
 * Whether a payout can be recorded from the view. Without a requested month (the
 * day-close mount) it always can: the server's month would be compared with the
 * browser clock, and a disagreement would show the notice with no way out. With a
 * month requested, only the current trading month is payable.
 */
export function canPayInView(requestedMonth: string | undefined, shownMonth: string | undefined, now: Date = new Date()): boolean {
  if (requestedMonth === undefined) return true;
  const shown = shownMonth ?? requestedMonth;
  return isCurrentTradingMonth(shown, now);
}

/** Qoldiq, or the amount paid beyond what was earned (an avans), without its minus. */
export function owedView(owed: string): { label: 'Qoldiq' | 'Ortiqcha berilgan'; amount: number; over: boolean } {
  const value = Number(owed);
  return value < 0
    ? { label: 'Ortiqcha berilgan', amount: -value, over: true }
    : { label: 'Qoldiq', amount: value, over: false };
}

/** What goes to the server: cash given is positive, cash taken back is negative. */
export function signedPayout(amount: number, mode: 'give' | 'take-back'): number {
  return mode === 'give' ? amount : -amount;
}

/** An amount for a Qoldiq or a payout: a negative one takes the real minus sign (U+2212), never a hyphen. */
export function signedMoney(amount: number): string {
  return amount < 0 ? `\u2212${formatMoney(-amount)}` : formatMoney(amount);
}

const spaced = (amount: number) => formatMoney(amount).replace(/ /g, ' ');

export function payoutToast(waiterName: string, signed: number): string {
  return signed >= 0
    ? `${waiterName}: ${spaced(signed)} so'm berildi`
    : `${waiterName}: ${spaced(-signed)} so'm qaytarib olindi`;
}

/** "2026-10-01" → "Qoldiq 01.10.2026 dan beri hisoblanadi." */
export function sinceNote(since: string): string {
  const [y, m, d] = since.split('-');
  return `Qoldiq ${d}.${m}.${y} dan beri hisoblanadi.`;
}

/**
 * One keypad press on a payout amount. The amount is checked by `parseSom`
 * (whole so'm, at most 15 digits), so a key that would break it does nothing.
 */
export function applyPayoutKey(current: number, key: KeypadKey): number {
  if (key === 'decimal') return current;
  let next: number;
  if (key === 'backspace') next = Math.floor(current / 10);
  else if (key === '000') next = current * 1000;
  else {
    const digit = Number(key);
    if (!Number.isInteger(digit)) return current;
    next = current * 10 + digit;
  }
  const parsed = parseSom(String(next), { allowZero: true });
  return parsed.ok ? parsed.value : current;
}
