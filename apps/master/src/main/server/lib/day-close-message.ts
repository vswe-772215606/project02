/**
 * The close of a trading day as the owner reads it in Telegram. Pure: every
 * figure comes in already computed (`closeFigures` in ./day-close, cash from
 * the ledger's money words); nothing is added up here. Names are escaped.
 */
import { escapeHtml } from './escape-html';
import { formatUZS } from './format';

export const UNCLOSED_HEADER = '<b>Kun yopilmadi</b> — kassa sanalmadi';
export const LATE_CHANGE_HEADER = "<b>Kun yopilgandan keyin o'zgardi</b>";
/** First line of the 05:00 update: it is a second full report and says it replaces the first. */
export const REPLACED_HEADER = "<b>Yangilangan hisobot — avvalgisi o'rniga</b>";
/** First line of a close's FIRST report when it goes after its day ended with money after the count (K5). */
export const LATE_SENT_HEADER = '<b>Kun yopilgan — hisobot kechikib yuborildi</b>';

export type CloseBlock = {
  closedAt: string; // "23:10", Tashkent wall clock
  closedBy: string;
  /** The count window, read from the close row and already formatted: "28.09 23:10 — 29.09 23:05". */
  span: string;
  /** The Kutilgan stored at the count, set only when the live figures differ from it (`figures().corrected`). */
  expectedAtClose: number | null;
  opening: number;
  cashIn: number;
  cashOut: number;
  expected: number;
  counted: number;
  diff: number;
  carryOver: number;
  handedOver: number;
  /** What the till still owes the waiters (Ofitsiantlar qoldig'i); the line is left out at 0. */
  unpaidService: number;
};

const som = (n: number) => `<b>${formatUZS(n)}</b> so'm`;

export function closeBlockLines(b: CloseBlock): string[] {
  const lines = ['━━━━━━━━━━━━━━━━━━━━', `<b>Kun yopildi</b> — ${escapeHtml(b.closedAt)}, ${escapeHtml(b.closedBy)}`];
  lines.push(
    `  Sanoq oralig'i: ${escapeHtml(b.span)}`,
    `  Ertalab kassada: ${som(b.opening)}`,
    `  Oraliqdagi naqd kirim: ${som(b.cashIn)}`,
    `  Oraliqdagi naqd chiqim: ${som(b.cashOut)}`,
    `  Kutilgan: ${som(b.expected)}`,
    `  Sanaldi: ${som(b.counted)}`,
  );
  const verdict = b.diff < 0 ? ' (kam)' : b.diff > 0 ? ' (ortiqcha)' : '';
  lines.push(`  Farq: ${som(b.diff)}${verdict}`);
  lines.push(`  Ertaga qoladi: ${som(b.carryOver)}`, `  Egasiga berildi: ${som(b.handedOver)}`);
  if (b.unpaidService !== 0) lines.push(`  Ofitsiantlar qoldig'i: ${som(b.unpaidService)}`);
  if (b.expectedAtClose !== null) lines.push(`  Tuzatilgan: sanoqdagi Kutilgan ${som(b.expectedAtClose)} edi`);
  return lines;
}

/** The money after the count, as the ledger reports it for [closedAt, day end). Nothing is added up here. */
export type AfterCountBlock = {
  from: string; // "23:10", Tashkent wall clock of the count
  kirimNaqd: string;
  kirimKarta: string;
  chiqimNaqd: string;
  closedCount: number;
};

const money = (v: string) => `<b>${formatUZS(Number(v))}</b> so'm`;

export function afterCountLines(b: AfterCountBlock): string[] {
  return [
    `<b>Sanoqdan keyin (${escapeHtml(b.from)} dan 05:00 gacha)</b>`,
    `  Kirim naqd: ${money(b.kirimNaqd)}`,
    `  Kirim karta: ${money(b.kirimKarta)}`,
    `  Chiqim naqd: ${money(b.chiqimNaqd)}`,
    `  Yopilgan buyurtmalar: <b>${b.closedCount}</b> ta`,
  ];
}

/** The figures a correction of a close can move: what was typed and what follows from it. */
export type CountFigures = {
  counted: number; diff: number; carryOver: number; handedOver: number;
  /** Only a first close's Ertalab kassada can be corrected; with it, the Kutilgan it moves. */
  opening?: number; expected?: number;
};

/** The screen's words for a Farq (`farqText` in the renderer's day-close-view). */
export function farqWord(diff: number): string {
  return diff < 0 ? 'Kam' : diff > 0 ? 'Ortiqcha' : "To'g'ri";
}

const COUNT_LABELS: Array<[keyof CountFigures, string]> = [
  ['opening', 'Ertalab kassada'],
  ['expected', 'Kutilgan'],
  ['counted', 'Sanaldi'],
  ['diff', 'Farq'],
  ['carryOver', 'Ertaga qoladi'],
  ['handedOver', 'Egasiga berildi'],
];

/** One line per figure that changed, before → after, in the close's own order. */
export function countChangeLines(before: CountFigures, after: CountFigures): string[] {
  // Kutilgan is shown only next to a changed Ertalab kassada, the one typed figure that moves it.
  const openingMoved = before.opening !== after.opening;
  return COUNT_LABELS
    .filter(([key]) => (key === 'expected' ? openingMoved : before[key] !== after[key]))
    .map(([key, label]) => {
      const line = `${label}: <b>${formatUZS(before[key] ?? 0)}</b> → <b>${formatUZS(after[key] ?? 0)}</b> so'm`;
      return key === 'diff' ? `${line} (${farqWord(after.diff)})` : line;
    });
}

/**
 * The day report's corrections (K4): how many DAY_CORRECTED and DAY_CLOSE_CORRECTED rows the trading
 * day holds, and how many of their messages did not reach the owner. Counts, read by the repository.
 */
export function correctionLines(t: { total: number; notDelivered: number }): string[] {
  if (t.total <= 0) return [];
  const lines = [`Tuzatishlar: ${t.total} ta`];
  if (t.notDelivered > 0) lines.push(`Shundan egasiga yetib bormagan: ${t.notDelivered} ta`);
  return lines;
}
