import { escapeHtml } from './escape-html';
import { formatDayKeyUZ, formatUZS } from './format';
import { farqWord } from './day-close-message';

/** The day's figures a correction reports. Kutilgan and Farq come with day close (P5). */
export type DaySnapshot = {
  profit: string; expected?: string; difference?: string;
  /** The trading day of the count Kutilgan and Farq belong to (a day split by a count has two). */
  countDay?: string;
};

/** The owner's message for a corrected past day: what changed, who did it, the figures either side. */
export function formatDayCorrection(m: {
  tradingDay: string;
  /** The corrected day is the current trading day (a pre-count entry): the caller decides, the clock is not read here. */
  isToday: boolean;
  what: string;
  actorName: string;
  before: DaySnapshot;
  /** null: the figure after the change could not be read (the change itself is saved). */
  after: DaySnapshot | null;
}): string {
  const change = (label: string, a: string, b: string) => `${label}: ${formatUZS(a)} → ${formatUZS(b)} so'm`;
  const after = m.after;
  const lines = [
    m.isToday ? '<b>Bugungi sanoq tuzatildi</b>' : "<b>O'tgan kun tuzatildi</b>",
    `Kun: ${formatDayKeyUZ(m.tradingDay)}`,
    `Nima: ${escapeHtml(m.what)}`,
    `Kim: ${escapeHtml(m.actorName)}`,
    after === null ? `Foyda: ${formatUZS(m.before.profit)} → noma'lum` : change('Foyda', m.before.profit, after.profit),
  ];
  if (after === null) return lines.join('\n');
  if (after.countDay !== undefined && after.countDay !== m.tradingDay) lines.push(`Sanoq kuni: ${formatDayKeyUZ(after.countDay)}`);
  if (m.before.expected !== undefined && after.expected !== undefined) {
    lines.push(change('Kutilgan', m.before.expected, after.expected));
  }
  if (m.before.difference !== undefined && after.difference !== undefined) {
    lines.push(`${change('Farq', m.before.difference, after.difference)} (${farqWord(Number(after.difference))})`);
  }
  return lines.join('\n');
}
