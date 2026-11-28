/**
 * Closing the day (money rules D12, §3.3). Whole so'm in, whole so'm out; no
 * Prisma, no clock, so the formulas are tested on their own.
 */
import { shiftTradingDay } from './time';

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
