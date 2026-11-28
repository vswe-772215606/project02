import { formatMoney } from './format';

/**
 * What typing does to the close form (money rules D12, §3.3) and how a saved close reads.
 *
 * The server owns the money. `closeView` is a PREVIEW of its `closeFigures` for the moment between
 * typing and saving, from the server's own `opening` and `movement` (naqd Kirim minus naqd Chiqim):
 *
 *   Kutilgan        = Ertalab kassada + movement
 *   Farq            = Sanaldi - Kutilgan
 *   Egasiga berildi = Sanaldi - Ertaga qoladi
 *
 * What is shown after saving is the server's response, never this arithmetic.
 */

/**
 * The count window's naqd figures, in the owner's Telegram words (`closeBlockLines`). Never the Kassa
 * panel's Kirim (naqd) / Chiqim (naqd): those are the trading day's, a different number (K10).
 */
export const WINDOW_CASH_LABELS = { cashIn: 'Oraliqdagi naqd kirim', cashOut: 'Oraliqdagi naqd chiqim' } as const;

export type FarqTone = 'owed' | 'live' | 'settled';
export type FarqWord = 'Kam' | 'Ortiqcha' | "To'g'ri";

export type CloseViewInput = {
  /** The server's Ertalab kassada (the previous Ertaga qoladi); null on the first close ever. */
  opening: number | null;
  /** What the admin typed as Ertalab kassada; only used when `opening` is null. */
  typedOpening: number | null;
  /** The window's naqd Kirim minus naqd Chiqim, from the server. */
  movement: number;
  counted: number;
  /** Sanaldi has been typed: 0 is a valid count once typed. */
  countedTyped: boolean;
  carryOver: number;
};

export type CloseView = {
  expected: number | null;
  diff: number | null;
  diffWord: FarqWord | null;
  tone: FarqTone | null;
  handedOver: number | null;
  shortage: boolean;
  error: string | null;
  canClose: boolean;
};

/** Mirrors the server's `closeInputError` (server/lib/day-close.ts), same words. */
export function closeInputError(i: {
  counted: number;
  carryOver: number;
  opening?: number;
  firstClose: boolean;
}): string | null {
  if (i.firstClose && i.opening === undefined) return "Birinchi yopish: ertalab kassada bo'lgan pulni kiriting";
  if (!i.firstClose && i.opening !== undefined) return 'Ertalab kassada oldingi yopishdan olinadi';
  if (i.carryOver > i.counted) return "Ertaga qoladigan pul sanalgan puldan ko'p bo'lishi mumkin emas";
  return null;
}

/** Farq in words: Kam below zero, Ortiqcha above, To'g'ri at zero. */
export function farqView(diff: number): { word: FarqWord; tone: FarqTone } {
  if (diff < 0) return { word: 'Kam', tone: 'owed' };
  if (diff > 0) return { word: 'Ortiqcha', tone: 'live' };
  return { word: "To'g'ri", tone: 'settled' };
}

export function closeView(input: CloseViewInput): CloseView {
  const firstClose = input.opening === null;
  const opening = input.opening ?? input.typedOpening;
  const expected = opening === null ? null : opening + input.movement;
  const message = closeInputError({
    counted: input.counted,
    carryOver: input.carryOver,
    opening: firstClose ? (input.typedOpening ?? undefined) : undefined,
    firstClose,
  });
  // Nothing is nagged before Sanaldi has been typed.
  const error = input.countedTyped ? message : null;

  if (!input.countedTyped) {
    return { expected, diff: null, diffWord: null, tone: null, handedOver: null, shortage: false, error, canClose: false };
  }
  const diff = expected === null ? null : input.counted - expected;
  const farq = diff === null ? null : farqView(diff);
  return {
    expected,
    diff,
    diffWord: farq?.word ?? null,
    tone: farq?.tone ?? null,
    handedOver: input.counted - input.carryOver,
    shortage: diff !== null && diff < 0,
    error,
    canClose: expected !== null && error === null,
  };
}

/** Farq as the row shows it: `-20 000 · Kam`, `0 · To'g'ri`. The ASCII minus formatMoney gives, a `+` on a surplus. */
export function farqText(diff: number): string {
  const { word } = farqView(diff);
  const figure = diff > 0 ? `+${formatMoney(diff)}` : formatMoney(diff);
  return `${figure} · ${word}`;
}

/** The form's head sub-line: `29.09.2026 · oldingi sanoqdan beri` (`kun boshidan` on the first close ever). */
export function closeHeadLine(day: string, firstClose: boolean): string {
  const [y, m, d] = day.split('-');
  return `${d}.${m}.${y} · ${firstClose ? 'kun boshidan' : 'oldingi sanoqdan beri'}`;
}

/**
 * The one line the close form shows when the count will close the previous trading day (a morning
 * count of a forgotten night): `Kechagi kun (28.11) yopiladi — tungi sanoq qilinmagan`. Null when the
 * close is of today. `day` and `closesDay` are the server's preview fields.
 */
export function closesDayLine(day: string, closesDay: string): string | null {
  if (closesDay === day) return null;
  const [, m, d] = closesDay.split('-');
  return `Kechagi kun (${d}.${m}) yopiladi — tungi sanoq qilinmagan`;
}

/**
 * The date Kunlik moliya shows after the clock moved: a screen that showed the trading day of its last
 * look (`lastToday`) follows the new one at 05:00; a date the admin picked stays.
 */
export function followToday(p: { picked: string; lastToday: string; today: string }): string {
  return p.picked === p.lastToday ? p.today : p.picked;
}

/** What Sanoqni tuzatish sends: Ertalab kassada only on the first close ever, where it was typed (K7). */
export function correctionBody(p: { counted: number; carryOver: number; firstClose: boolean; typedOpening: number }): {
  counted: number;
  carryOver: number;
  opening?: number;
} {
  return p.firstClose
    ? { counted: p.counted, carryOver: p.carryOver, opening: p.typedOpening }
    : { counted: p.counted, carryOver: p.carryOver };
}

/** The close form's foot line after a first Escape (or Bekor qilish) with typed figures (K11). */
export const LEAVE_WARNING = "Kiritilgan sonlar o'chadi. Chiqish uchun yana Esc bosing.";

/**
 * Leaving the close form (Escape or Bekor qilish). With nothing typed it leaves at once. With a typed
 * Sanaldi, Ertaga qoladi or Ertalab kassada the first press only warns (`warned`); the second leaves.
 * Typing anything clears the warning (the form sets `warned` back to false).
 */
export function leaveStep(p: { typed: boolean; warned: boolean }): { leave: boolean; warned: boolean } {
  if (!p.typed || p.warned) return { leave: true, warned: false };
  return { leave: false, warned: true };
}

/** The server's answer to a close, as far as the owner's report goes (`PENDING` is a report still going out). */
export type ReportOutcome = 'SENT' | 'BOT_OFF' | 'FAILED' | 'OFF' | 'PENDING';

/**
 * The report line of a closed day. `reportSentAt` is the record; `outcome` is only known to the screen
 * that has just closed the day, and is what tells "not configured" from "not yet sent".
 */
export function reportLine(reportSentAt: string | null, outcome?: ReportOutcome): string {
  if (reportSentAt || outcome === 'SENT') return 'Hisobot egasiga yuborildi';
  if (outcome === 'OFF') return "Hisobot yuborilmaydi: Telegram sozlanmagan yoki o'chirilgan";
  return "Hisobot hali yuborilmadi — 05:00 dan keyin qayta yuboriladi";
}

/** The summary head's sub-line, `23:10 · Admin`: the time of the count in Tashkent and who saved it. */
export function closedByLine(closedAt: string, who: string, formatDateTime: (v: string) => string): string {
  return `${formatDateTime(closedAt).slice(-5)} · ${who}`;
}
