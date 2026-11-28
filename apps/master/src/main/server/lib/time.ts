/**
 * Time helpers for Asia/Tashkent (UTC+5, no DST): the trading-day API.
 *
 * A trading day runs 05:00 to 05:00 Tashkent, so a bill closed at 02:30 belongs
 * to the evening before. Every day range, "today", month range and scheduler
 * clock goes through the helpers below; they are the only way to ask which day
 * an instant is on.
 *
 * Stored instants are real instants. All ranges are half-open [start, end):
 * use `gte: start, lt: end` in Prisma `where`.
 */

import { Errors } from './errors';


const MS_PER_DAY = 24 * 60 * 60 * 1000;
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
const ISO_MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;

// ─── The trading day (money rules D11) ───────────────────────────────────
//
// A trading day runs from 05:00 Tashkent to 05:00 the next morning: a bill
// closed at 02:30 belongs to the evening before. Every day-range query and
// every "today" goes through these helpers. Stored instants and printed
// timestamps keep the real time; only grouping uses the trading day.

/** Tashkent is UTC+5 all year (no daylight saving since 1992). */
const TASHKENT_OFFSET_MS = 5 * 60 * 60 * 1000;
export const TRADING_DAY_START_HOUR = 5;
const TRADING_DAY_START_MS = TRADING_DAY_START_HOUR * 60 * 60 * 1000;
const MINUTES_PER_DAY = 24 * 60;

/** UTC midnight of `key` read as a calendar date, in ms. NaN when malformed. */
function utcMidnightMs(key: string): number {
  return Date.parse(`${key}T00:00:00.000Z`);
}

/** "YYYY-MM-DD" that names a real calendar day ("2026-02-30" does not). */
export function isTradingDayKey(key: string): boolean {
  if (!ISO_DAY.test(key)) return false;
  const ms = utcMidnightMs(key);
  return Number.isFinite(ms) && new Date(ms).toISOString().slice(0, 10) === key;
}

function assertTradingDayKey(key: string): void {
  if (!isTradingDayKey(key)) throw Errors.Validation(`Sana noto'g'ri: ${key}`);
}

/**
 * The trading day containing `at`, as "YYYY-MM-DD". Shift into Tashkent wall
 * time, then back by the 05:00 start: what is left is a UTC calendar date that
 * names the trading day. Both shifts are 5 h, so this is also the instant's own
 * UTC date — the identity `apps/mobile` relies on; `time.test.ts` pins it.
 */
export function tradingDayOf(at: Date = new Date()): string {
  return new Date(at.getTime() + TASHKENT_OFFSET_MS - TRADING_DAY_START_MS).toISOString().slice(0, 10);
}

/** 05:00 Tashkent on `dayKey` — the day anchor every Date-taking service expects. */
export function tradingDayStart(dayKey: string): Date {
  assertTradingDayKey(dayKey);
  return new Date(utcMidnightMs(dayKey) - TASHKENT_OFFSET_MS + TRADING_DAY_START_MS);
}

/** Half-open [05:00 dayKey, 05:00 the next day). Use `gte: start, lt: end`. */
export function tradingDayRange(dayKey: string): { start: Date; end: Date } {
  const start = tradingDayStart(dayKey);
  return { start, end: new Date(start.getTime() + MS_PER_DAY) };
}

/** The range of the trading day `at` falls in. */
export function tradingDayRangeAt(at: Date = new Date()): { start: Date; end: Date } {
  return tradingDayRange(tradingDayOf(at));
}

/** `dayKey` moved by `days` calendar days. */
export function shiftTradingDay(dayKey: string, days: number): string {
  assertTradingDayKey(dayKey);
  return new Date(utcMidnightMs(dayKey) + days * MS_PER_DAY).toISOString().slice(0, 10);
}

/** Start of the trading day `daysAgo` before the one in progress at `now`. */
export function tradingDayAnchor(daysAgo = 0, now: Date = new Date()): Date {
  return tradingDayStart(shiftTradingDay(tradingDayOf(now), -daysAgo));
}

export function isSameTradingDay(a: Date, b: Date): boolean {
  return tradingDayOf(a) === tradingDayOf(b);
}

/** "YYYY-MM" of the trading day containing `at`. */
export function tradingMonthOf(at: Date = new Date()): string {
  return tradingDayOf(at).slice(0, 7);
}

/** Half-open [05:00 on the 1st, 05:00 on the next month's 1st). */
export function tradingMonthRange(yyyyMm: string): { start: Date; end: Date } {
  if (!ISO_MONTH.test(yyyyMm)) throw Errors.Validation(`Oy noto'g'ri: ${yyyyMm}`);
  const year = Number(yyyyMm.slice(0, 4));
  const month = Number(yyyyMm.slice(5, 7)); // 1..12
  const next = month === 12 ? `${year + 1}-01` : `${year}-${String(month + 1).padStart(2, '0')}`;
  return { start: tradingDayStart(`${yyyyMm}-01`), end: tradingDayStart(`${next}-01`) };
}

/** Minutes since the trading day began, 0..1439: 05:00 -> 0, 23:30 -> 1110, 04:59 -> 1439. */
export function tradingMinutes(at: Date = new Date()): number {
  const ms = at.getTime() + TASHKENT_OFFSET_MS - TRADING_DAY_START_MS;
  return Math.floor((((ms % MS_PER_DAY) + MS_PER_DAY) % MS_PER_DAY) / 60_000);
}

/** A wall-clock time on the trading clock: 23:30 -> 1110, 02:00 -> 1260. */
export function clockToTradingMinutes(hh: number, mm: number): number {
  const minutes = hh * 60 + mm - TRADING_DAY_START_HOUR * 60;
  return ((minutes % MINUTES_PER_DAY) + MINUTES_PER_DAY) % MINUTES_PER_DAY;
}
