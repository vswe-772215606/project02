/**
 * The trading day on the renderer side (money rules D11): it runs from 05:00
 * Tashkent to 05:00 the next morning, so at 02:00 "today" is the evening
 * before. Same rule as the server's `lib/time.ts` `tradingDayOf`; both test
 * files pin the same instants. Tashkent is UTC+5 all year.
 */
const TASHKENT_OFFSET_MS = 5 * 60 * 60 * 1000;
const TRADING_DAY_START_MS = 5 * 60 * 60 * 1000;
const MS_PER_DAY = 86_400_000;

export type RangePreset = 'today' | 'yesterday' | 'this-week' | 'last-week' | 'this-month' | 'last-month' | 'last-30';

/** "YYYY-MM-DD" of the trading day containing `at`. */
export function tradingDayKey(at: Date = new Date()): string {
  return new Date(at.getTime() + TASHKENT_OFFSET_MS - TRADING_DAY_START_MS).toISOString().slice(0, 10);
}

export function tradingMonthKey(at: Date = new Date()): string {
  return tradingDayKey(at).slice(0, 7);
}

/** True when `month` ("YYYY-MM") is the month the trading day containing `now` is in. */
export function isCurrentTradingMonth(month: string, now: Date = new Date()): boolean {
  return month === tradingMonthKey(now);
}

export function shiftDayKey(key: string, days: number): string {
  return new Date(Date.parse(`${key}T00:00:00.000Z`) + days * MS_PER_DAY).toISOString().slice(0, 10);
}

export function isSameTradingDay(a: string | Date, b: Date = new Date()): boolean {
  return tradingDayKey(new Date(a)) === tradingDayKey(b);
}

/** Inclusive trading-day range for a preset button. Weeks start on Monday. */
export function presetRange(preset: RangePreset, now: Date = new Date()): { from: string; to: string } {
  const today = tradingDayKey(now);
  const month = today.slice(0, 7);
  switch (preset) {
    case 'today':
      return { from: today, to: today };
    case 'yesterday': {
      const y = shiftDayKey(today, -1);
      return { from: y, to: y };
    }
    case 'this-week': {
      const dow = new Date(`${today}T00:00:00.000Z`).getUTCDay(); // 0 = Sunday
      return { from: shiftDayKey(today, -((dow + 6) % 7)), to: today };
    }
    case 'last-week': {
      const dow = new Date(`${today}T00:00:00.000Z`).getUTCDay();
      const monday = shiftDayKey(today, -((dow + 6) % 7) - 7);
      return { from: monday, to: shiftDayKey(monday, 6) };
    }
    case 'this-month':
      return { from: `${month}-01`, to: today };
    case 'last-month': {
      const lastDay = shiftDayKey(`${month}-01`, -1);
      return { from: `${lastDay.slice(0, 7)}-01`, to: lastDay };
    }
    case 'last-30':
      return { from: shiftDayKey(today, -29), to: today };
  }
}

/**
 * Between 00:00 and 05:00 the sales still go to the evening's trading day;
 * Kunlik moliya says so beside its date. Null the rest of the day, and null
 * when `pickedDay` is given and is not the current trading day (the note is
 * about tonight, not about the day on screen).
 */
export function nightNote(now: Date = new Date(), pickedDay?: string): string | null {
  if (pickedDay !== undefined && pickedDay !== tradingDayKey(now)) return null;
  const tashkentHour = new Date(now.getTime() + TASHKENT_OFFSET_MS).getUTCHours();
  if (tashkentHour >= 5) return null;
  const [, mm, dd] = tradingDayKey(now).split('-');
  return `05:00 gacha savdo ${dd}.${mm} kuniga yoziladi`;
}

/**
 * The word a "today" caption starts with: `Bugungi` only when the day on screen is the current trading day, `Shu kungi`
 * for any other picked day (a caption saying "today" over yesterday's figures is a lie).
 */
export function dayWord(pickedDay: string, currentTradingDay: string): 'Bugungi' | 'Shu kungi' {
  return pickedDay === currentTradingDay ? 'Bugungi' : 'Shu kungi';
}
