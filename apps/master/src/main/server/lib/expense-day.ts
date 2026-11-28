import { tradingDayOf } from './time';

export type ExpenseDayDecision =
  | { ok: true; isCorrection: boolean }
  | { ok: false; error: 'FUTURE_DAY' | 'PAST_DAY_NEEDS_CORRECTION' };

/**
 * Whether money at `at` (in trading day `day`) changes something already counted or reported, so
 * it must be a correction (money rules D13): its trading day is before today and counts as closed
 * (`dayCorrectionService.isClosedDay`, a close recorded or not), or its moment lies inside a
 * window a close has counted, i.e. before the latest close's `closedAt`. Windows are half-open: a
 * moment exactly at the count belongs to the next window. The one rule for an expense and its undo.
 */
export function isCountedMoment(p: {
  day: string;
  today: string;
  pastDayClosed: boolean;
  at: Date;
  latestCloseAt: Date | null;
}): boolean {
  if (p.day < p.today && p.pastDayClosed) return true;
  return p.latestCloseAt !== null && p.at.getTime() < p.latestCloseAt.getTime();
}

/**
 * Which day an expense may be written to (money rules D13, D23). Keys are trading-day strings
 * (`YYYY-MM-DD`) and compare as strings. `closed` is `isCountedMoment` for the entry's moment.
 *
 *  - a later day than today: refused, flag or not;
 *  - a counted moment (a closed past day, or today before today's count) without the flag: refused;
 *  - a counted moment with the flag: a correction, however far back;
 *  - anything else (today after the count, even with the flag): an ordinary entry.
 */
export function expenseDayRule(p: {
  day: string;
  today: string;
  closed: boolean;
  correction: boolean;
}): ExpenseDayDecision {
  if (p.day > p.today) return { ok: false, error: 'FUTURE_DAY' };
  if (p.closed && !p.correction) return { ok: false, error: 'PAST_DAY_NEEDS_CORRECTION' };
  if (p.closed) return { ok: true, isCorrection: true };
  return { ok: true, isCorrection: false };
}

/**
 * Whether a stored entry is a correction (the list's `isCorrection`): written on a later trading
 * day than the one it belongs to, or written after a count that already held its moment
 * (`occurredAt < closedAt <= createdAt`). An entry made before the count is ordinary.
 */
export function isCorrectionRow(p: { occurredAt: Date; createdAt: Date; closedAts: Date[] }): boolean {
  if (tradingDayOf(p.occurredAt) < tradingDayOf(p.createdAt)) return true;
  const o = p.occurredAt.getTime();
  const c = p.createdAt.getTime();
  return p.closedAts.some((d) => o < d.getTime() && d.getTime() <= c);
}

/** How far ahead of the server clock an entry's moment may be: another device's clock running fast. */
export const FUTURE_TOLERANCE_MS = 60_000;

/**
 * Whether an expense's moment lies after the moment it is written (beyond the clock tolerance). Such
 * an entry, later the same trading day, would skip the count made before that moment and land in
 * the next window, where no back-dated check sees it.
 */
export function isLaterThanNow(at: Date, now: Date): boolean {
  return at.getTime() > now.getTime() + FUTURE_TOLERANCE_MS;
}
