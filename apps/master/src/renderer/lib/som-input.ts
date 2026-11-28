const MAX_SOM_DIGITS = 15;

export type SomParse = { ok: true; value: number } | { ok: false; message: string };

/**
 * A typed so'm amount, checked the way the server checks it (PRD 14 G3): whole,
 * not negative, and above 0 unless zero is allowed. Group spaces are ignored.
 */
export function parseSom(text: string, opts: { allowZero: boolean }): SomParse {
  const raw = text.replace(/[\s ]/g, '');
  if (raw === '') return { ok: false, message: 'Summani kiriting' };
  if (/^-?\d+[.,]\d+$/.test(raw)) return { ok: false, message: "Summa butun so'mda bo'lishi kerak" };
  if (!/^-?\d+$/.test(raw)) return { ok: false, message: "Summa raqam bo'lishi kerak" };
  // The server takes at most 15 digits (server/lib/money-input.ts), which is
  // also below Number.MAX_SAFE_INTEGER, so the figure below stays exact.
  if (raw.replace(/^0+/, '').length > MAX_SOM_DIGITS) return { ok: false, message: 'Summa juda katta' };
  const value = Number(raw);
  if (value < 0) return { ok: false, message: "Summa manfiy bo'lishi mumkin emas" };
  if (value === 0 && !opts.allowZero) return { ok: false, message: "Summa 0 dan katta bo'lishi kerak" };
  return { ok: true, value };
}

/** The most digits an amount field takes: 999 999 999 999 so'm, well inside the server's 15. */
export const MAX_AMOUNT_DIGITS = 12;

const significantDigits = (digits: string): number => digits.replace(/^0+/, '').length;

/**
 * What an amount text field holds after the user edited it from `previous` to `next` (whole so'm, digits only).
 * A `.` or `,` anywhere is refused and the previous text kept: a typed separator is ignored (it used to be swallowed
 * and glue the digits after it on, so `1500.5` became 15 005) and a pasted `1500.5` or `1 500,50` is refused, because
 * `parseSom` has no rule that drops a fraction, it refuses one. Group spaces, no-break spaces and other non-digits are
 * dropped; more than 12 digits refuses the edit; leading zeros are trimmed down to one.
 */
export function amountTextEdit(previous: string, next: string): string {
  if (/[.,]/.test(next)) return previous;
  const digits = next.replace(/\D/g, '');
  if (significantDigits(digits) > MAX_AMOUNT_DIGITS) return previous;
  return digits.replace(/^0+(?=\d)/, '');
}

/** One key of the on-screen pad applied to `value`; a key that would pass 12 digits does nothing. */
export function keypadAmount(value: number, key: string): number {
  let next = value;
  if (key === 'backspace') next = Math.floor(value / 10);
  else if (key === '000') next = value * 1000;
  else if (/^\d$/.test(key)) next = value * 10 + Number(key);
  else return value;
  return String(next).length > MAX_AMOUNT_DIGITS ? value : next;
}
