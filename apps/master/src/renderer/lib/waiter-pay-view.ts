import type { KeypadKey } from '@/components/blocks';
import { formatMoney } from '@/lib/format';
import { parseSom } from '@/lib/som-input';

/** Pure decisions behind Maoshlar (money rules D16, D25), kept out of the components so they are tested. */

const MONTHS = [
  'Yanvar', 'Fevral', 'Mart', 'Aprel', 'May', 'Iyun',
  'Iyul', 'Avgust', 'Sentabr', 'Oktabr', 'Noyabr', 'Dekabr',
];

/** "2026-10" → "Oktabr 2026". */
export function monthLabel(month: string): string {
  const [year, mm] = month.split('-').map(Number) as [number, number];
  return `${MONTHS[mm - 1]} ${year}`;
}

type Range = { from: string; to: string };

const dayMonth = (key: string) => `${key.slice(8, 10)}.${key.slice(5, 7)}`;

/**
 * An inclusive range of day keys as people write it: "30.11 – 06.12.2026", the
 * first year only when it differs ("29.12.2025 – 04.01.2026"), one day alone as
 * "06.12.2026".
 */
export function rangeLabel(from: string, to: string): string {
  const end = `${dayMonth(to)}.${to.slice(0, 4)}`;
  if (from === to) return end;
  const start = from.slice(0, 4) === to.slice(0, 4) ? dayMonth(from) : `${dayMonth(from)}.${from.slice(0, 4)}`;
  return `${start} – ${end}`;
}

/** The days a payout pays for, "30.11 – 06.12.2026 uchun"; null when it names none. */
export function periodLabel(payout: { periodFrom: string | null; periodTo: string | null }): string | null {
  if (!payout.periodFrom || !payout.periodTo) return null;
  return `${rangeLabel(payout.periodFrom, payout.periodTo)} uchun`;
}

/**
 * The range after one of its dates is edited: it never ends after today (a day
 * that has not happened earned nothing, and the server refuses a payout for it),
 * and the edited end wins when the two cross. An emptied date field changes nothing.
 */
export function editRange(range: Range, edit: { from?: string; to?: string }, today: string): Range {
  const cap = (key: string) => (key > today ? today : key);
  if (edit.from) {
    const from = cap(edit.from);
    return { from, to: from > range.to ? from : cap(range.to) };
  }
  if (edit.to) {
    const to = cap(edit.to);
    return { from: to < range.from ? to : range.from, to };
  }
  return range;
}

/** What is left of the range, or the amount given beyond what the range earned, without its minus. */
export function dueView(due: string): { label: "Davr qoldig'i" | 'Ortiqcha berilgan'; amount: number; over: boolean } {
  const value = Number(due);
  return value < 0
    ? { label: 'Ortiqcha berilgan', amount: -value, over: true }
    : { label: "Davr qoldig'i", amount: value, over: false };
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
