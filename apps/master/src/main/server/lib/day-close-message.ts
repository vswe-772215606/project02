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
export type CountFigures = { counted: number; diff: number; carryOver: number; handedOver: number };

const COUNT_LABELS: Array<[keyof CountFigures, string]> = [
  ['counted', 'Sanaldi'],
  ['diff', 'Farq'],
  ['carryOver', 'Ertaga qoladi'],
  ['handedOver', 'Egasiga berildi'],
];

/** One line per figure that changed, before → after, in the close's own order. */
export function countChangeLines(before: CountFigures, after: CountFigures): string[] {
  return COUNT_LABELS
    .filter(([key]) => before[key] !== after[key])
    .map(([key, label]) => `${label}: <b>${formatUZS(before[key])}</b> → <b>${formatUZS(after[key])}</b> so'm`);
}
