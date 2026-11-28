/**
 * Closing the day (money rules D12, §3.3). Whole so'm in, whole so'm out; no
 * Prisma, no clock, so the formulas are tested on their own.
 */
import { clockToTradingMinutes, shiftTradingDay, tradingDayOf, tradingMinutes } from './time';

export type CloseInput = { opening: number; cashIn: number; cashOut: number; counted: number; carryOver: number };
export type CloseFigures = { expected: number; diff: number; handedOver: number };

export function closeFigures(i: CloseInput): CloseFigures {
  const expected = i.opening + i.cashIn - i.cashOut;
  return { expected, diff: i.counted - expected, handedOver: i.counted - i.carryOver };
}

export function closeInputError(i: { counted: number; carryOver: number; opening?: number; firstClose: boolean }): string | null {
  if (i.firstClose && i.opening === undefined) return "Birinchi yopish: ertalab kassada bo'lgan pulni kiriting";
  if (!i.firstClose && i.opening !== undefined) return 'Ertalab kassada oldingi yopishdan olinadi';
  if (i.carryOver > i.counted) return "Ertaga qoladigan pul sanalgan puldan ko'p bo'lishi mumkin emas";
  return null;
}

/**
 * The trading day a count made at `now` closes. A count between 05:00 and 12:00 Tashkent, when the
 * previous trading day has no close, is that previous day's close: the night count was forgotten
 * and made in the morning. Otherwise it is the current trading day's close. (A default ruled by the
 * controller pending the owner's answer to the "morning count" question.)
 */
export function closeDayFor(now: Date, previousTradingDayHasClose: boolean): string {
  const today = tradingDayOf(now);
  if (!previousTradingDayHasClose && tradingMinutes(now) < clockToTradingMinutes(12, 0)) return shiftTradingDay(today, -1);
  return today;
}

/** Trading days that have ended and still owe the owner their report (D21). */
export function reportDaysDue(lastDone: string | null, currentDay: string, cap = 7): string[] {
  if (cap <= 0) return [];
  const lastEnded = shiftTradingDay(currentDay, -1);
  if (!lastDone) return [lastEnded];
  // Only the `cap` latest ended days can be reported, so never walk further back than that.
  const oldest = shiftTradingDay(lastEnded, -(cap - 1));
  const afterDone = shiftTradingDay(lastDone, 1);
  const days: string[] = [];
  for (let d = afterDone > oldest ? afterDone : oldest; d <= lastEnded; d = shiftTradingDay(d, 1)) days.push(d);
  return days;
}

/**
 * Where a correction's moment is booked so it stays inside the count that holds its day: a moment
 * before the count stays; at or after it moves to one millisecond before the count, but never
 * before the count's window start or the day's start (a count in the first second of a day).
 * Only a count at the very start of the day leaves nowhere to go: the stamp is then the day start.
 */
export function stampWithin(p: { at: Date; closedAt: Date; windowStart: Date; dayStart: Date }): Date {
  if (p.at.getTime() < p.closedAt.getTime()) return p.at;
  return new Date(Math.max(p.closedAt.getTime() - 1, p.windowStart.getTime(), p.dayStart.getTime()));
}
