/**
 * The close of a trading day as the owner reads it in Telegram. Pure: every
 * figure comes in already computed (`closeFigures` in ./day-close, cash from
 * the ledger's money words); nothing is added up here. Names are escaped.
 */
import { escapeHtml } from './escape-html';
import { formatUZS } from './format';

export const UNCLOSED_HEADER = '<b>Kun yopilmadi</b> — kassa sanalmadi';
export const LATE_CHANGE_HEADER = "<b>Kun yopilgandan keyin o'zgardi</b>";

export type CloseBlock = {
  closedAt: string; // "23:10", Tashkent wall clock
  closedBy: string;
  /** Set only when the close covers more than one trading day: "28.09.2026 23:00 — 01.10.2026 23:00". */
  windowFrom: string | null;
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
  if (b.windowFrom) lines.push(`  Davr: ${escapeHtml(b.windowFrom)}`);
  lines.push(
    `  Ertalab kassada: ${som(b.opening)}`,
    `  Naqd kirim: ${som(b.cashIn)}`,
    `  Naqd chiqim: ${som(b.cashOut)}`,
    `  Kutilgan: ${som(b.expected)}`,
    `  Sanaldi: ${som(b.counted)}`,
  );
  const verdict = b.diff < 0 ? ' (kam)' : b.diff > 0 ? ' (ortiqcha)' : '';
  lines.push(`  Farq: ${som(b.diff)}${verdict}`);
  lines.push(`  Ertaga qoladi: ${som(b.carryOver)}`, `  Egasiga berildi: ${som(b.handedOver)}`);
  if (b.unpaidService !== 0) lines.push(`  Ofitsiantlar qoldig'i: ${som(b.unpaidService)}`);
  return lines;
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
