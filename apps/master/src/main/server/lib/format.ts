/**
 * "1 234 567" — space-grouped whole so'm.
 *
 * Plain ASCII space as the thousands separator: NBSP (U+00A0, UTF-8 0xC2 0xA0)
 * renders as a Chinese glyph on printers whose default code page is GB18030.
 * The renderer's `formatMoney` uses NBSP instead, because a screen has no such
 * constraint and a figure should not wrap mid-number.
 *
 * Grouping is applied explicitly rather than via `toLocaleString('uz-UZ')`:
 * that locale resolves to a comma separator in Node's ICU data, so the old
 * comma-to-space substitution was doing the real work — and it silently let
 * fractions through, because no `maximumFractionDigits` was ever set.
 */
export function formatUZS(amount: number | string): string {
  const parsed = typeof amount === 'string' ? Number(amount) : amount;
  if (!Number.isFinite(parsed)) return '0';
  const rounded = Math.round(parsed);
  const sign = rounded < 0 ? '-' : '';
  const digits = Math.abs(rounded).toFixed(0);
  return sign + digits.replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
}

const TASHKENT_OFFSET_MS = 5 * 60 * 60 * 1000; // UTC+5 all year
const UZBEK_MONTHS = [
  'Yanvar', 'Fevral', 'Mart', 'Aprel', 'May', 'Iyun',
  'Iyul', 'Avgust', 'Sentabr', 'Oktabr', 'Noyabr', 'Dekabr',
] as const;
const pad = (n: number) => String(n).padStart(2, '0');

/**
 * Tashkent wall-clock parts of an instant, read through UTC getters so the
 * machine's own time zone never matters (issue 34: a till set to UTC printed
 * 19:30 on a bill closed at 00:30).
 */
function tashkentParts(value: Date) {
  const t = new Date(value.getTime() + TASHKENT_OFFSET_MS);
  return { year: t.getUTCFullYear(), month: t.getUTCMonth() + 1, day: t.getUTCDate(), hours: t.getUTCHours(), minutes: t.getUTCMinutes() };
}

/** "30.09.2026 02:30" — the real Tashkent date and time, for paper. */
export function formatDateTimeUZ(value: Date): string {
  const p = tashkentParts(value);
  return `${pad(p.day)}.${pad(p.month)}.${p.year} ${pad(p.hours)}:${pad(p.minutes)}`;
}

/** "30.09 02:30" — a row time on the PDF. */
export function formatDayMonthTimeUZ(value: Date): string {
  const p = tashkentParts(value);
  return `${pad(p.day)}.${pad(p.month)} ${pad(p.hours)}:${pad(p.minutes)}`;
}

/** "29.09.2026" for a day key. */
export function formatDayKeyUZ(dayKey: string): string {
  const [yyyy, mm, dd] = dayKey.split('-');
  return `${dd}.${mm}.${yyyy}`;
}

/** "29 Sentabr 2026" for a day key. */
export function formatDayKeyLongUZ(dayKey: string): string {
  const [yyyy, mm, dd] = dayKey.split('-');
  return `${Number(dd)} ${UZBEK_MONTHS[Number(mm) - 1] ?? mm} ${yyyy}`;
}
