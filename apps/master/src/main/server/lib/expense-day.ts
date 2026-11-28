export type ExpenseDayDecision =
  | { ok: true; isCorrection: boolean }
  | { ok: false; error: 'FUTURE_DAY' | 'PAST_DAY_NEEDS_CORRECTION' };

/**
 * Which day an expense may be written to (money rules D13, D23). Keys are trading-day strings
 * (`YYYY-MM-DD`) and compare as strings. `closed` comes from `dayCorrectionService.isClosedDay`.
 *
 *  - a later day than today: refused, flag or not;
 *  - a closed past day without the correction flag: refused;
 *  - a closed past day with the flag: a correction, however far back;
 *  - anything else (today, even with the flag): an ordinary entry.
 */
export function expenseDayRule(p: {
  day: string;
  today: string;
  closed: boolean;
  correction: boolean;
}): ExpenseDayDecision {
  if (p.day > p.today) return { ok: false, error: 'FUTURE_DAY' };
  if (p.day < p.today && p.closed && !p.correction) return { ok: false, error: 'PAST_DAY_NEEDS_CORRECTION' };
  if (p.day < p.today && p.closed) return { ok: true, isCorrection: true };
  return { ok: true, isCorrection: false };
}
