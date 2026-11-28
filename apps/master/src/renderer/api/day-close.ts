import { api } from './client';
import type { ReportOutcome } from '@/lib/day-close-view';

/**
 * Closing the day (money rules D12). Typed from what `day-close.service.ts` returns: every amount is a
 * string of whole so'm. The renderer shows these and does no arithmetic on a saved close.
 *
 * Errors come back as `Error` with `.code`: `DAY_ALREADY_CLOSED` (409), `DAY_CLOSE_STALE` (409, the
 * message names the new Kutilgan where the server knows it), `DAY_CLOSE_NOT_LATEST` (409), `VALIDATION_ERROR` (400).
 */

export type UnpaidWaiterRow = { waiterId: string; waiterName: string; owed: string };

/** What a close made now would say (`GET /api/day-close/current`). */
export type DayClosePreview = {
  /** The current trading day. */
  day: string;
  /** The day a count made now closes: the previous day for a morning count of a forgotten night. */
  closesDay: string;
  /** `closesDay` already has its close. */
  alreadyClosed: boolean;
  /** No close exists yet: Ertalab kassada is typed, `opening` and `expected` are null. */
  firstClose: boolean;
  windowStart: string;
  opening: string | null;
  cashIn: string;
  cashOut: string;
  /** naqd Kirim minus naqd Chiqim over the window (may be negative). */
  movement: string;
  expected: string | null;
  // server: Task 5 (today these are always empty / '0' / 0)
  unpaidWaiters: UnpaidWaiterRow[];
  unpaidTotal: string;
  openOrders: number;
};

export type DayCloseDto = {
  id: string;
  day: string;
  windowStart: string;
  closedAt: string;
  closedBy: { id: string; fullName: string };
  opening: string;
  cashIn: string;
  cashOut: string;
  expected: string;
  counted: string;
  diff: string;
  carryOver: string;
  handedOver: string;
  expectedAtClose: string;
  /** Kutilgan is no longer what it was when the count was saved. */
  corrected: boolean;
  /** Sanaldi, Ertaga qoladi or Ertalab kassada was retyped (Sanoqni tuzatish). */
  countCorrected: boolean;
  unpaidServiceAtClose: string;
  reportSentAt: string | null;
  /** Only the latest close can be corrected. */
  isLatest: boolean;
  /** The first close ever: its Ertalab kassada was typed, so a correction may retype it. */
  firstClose: boolean;
};

/** The owner's report outcome of a close. */
// The server's outcome: SENT, BOT_OFF, FAILED, OFF (switched off) or PENDING (still sending after 5 s).
export type DayCloseReport = ReportOutcome;

export type CloseBody = {
  counted: number;
  carryOver: number;
  /** Only on the first close ever. */
  opening?: number;
  /** The Kutilgan the admin counted against; the server refuses a stale one. */
  expectedSeen: number;
};

/** A correction names no `expectedSeen`; `opening` only on a first close. */
export type CorrectBody = { counted: number; carryOver: number; opening?: number };

export const dayCloseApi = {
  current: () => api.get<DayClosePreview>('/api/day-close/current'),
  forDay: (day: string) => api.get<{ close: DayCloseDto | null }>(`/api/day-close/day/${day}`),
  close: (body: CloseBody) => api.post<{ close: DayCloseDto; report: DayCloseReport }>('/api/day-close', body),
  // server: Task 7
  correct: (id: string, body: CorrectBody) => api.patch<{ close: DayCloseDto }>(`/api/day-close/${id}`, body),
};
