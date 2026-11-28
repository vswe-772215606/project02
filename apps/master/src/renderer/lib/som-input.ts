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
