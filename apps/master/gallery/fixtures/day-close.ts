import type { DayCloseDto, DayClosePreview, UnpaidWaiterRow } from '@/api/day-close';
import { moneyOfDay } from './finance';
import { dayKey, daysAgo, errorJson, json, splitPath, type RouteHandler } from './util';

/**
 * Closing the day, as the server answers it.
 *
 * Which screens the controller can reach (the day picker on Kunlik moliya chooses the day):
 *   today, default         not closed, a LATER close (Ertalab kassada 200 000 from the last count), two waiters
 *                          with unpaid Qoldiq and 1 open order — type a Sanaldi below 1 280 750 for a shortage
 *   today, ?dayClose=first not closed, the FIRST close ever (Ertalab kassada is typed)
 *   today, ?dayClose=morning yesterday has no close: a count now closes YESTERDAY (the form says
 *                          "Kechagi kun (DD.MM) yopiladi — tungi sanoq qilinmagan")
 *   yesterday              closed, Farq 0 "To'g'ri", marked Tuzatildi, the latest close (Sanoqni tuzatish offered)
 *   2 days ago             closed with a shortage, report not yet sent, not the latest
 *   3 days ago             closed with unpaid waiter Qoldiq 35 000
 *   4 days ago             no close: the Kassa panel with the "Kun yopilmadi" chip
 * With ?dayClose=first, the close made here is a first close: Sanoqni tuzatish offers its Ertalab kassada.
 * `?report=off` makes a close made here answer that the report is switched off.
 * A close made here is kept until the page reloads; an expense or a waiter payout entered meanwhile moves the preview.
 */

const params = typeof window === 'undefined' ? new URLSearchParams() : new URLSearchParams(window.location.search);
const FIRST_CLOSE = params.get('dayClose') === 'first';
const MORNING = params.get('dayClose') === 'morning';
const REPORT = params.get('report') === 'off' ? ('OFF' as const) : ('SENT' as const);

const TODAY = dayKey(0);
// The day a count made now closes (the server's `closesDay`).
const CLOSES_DAY = MORNING ? dayKey(1) : TODAY;
const OPENING = 200000;
// The window runs from the last count to now, so the default fixture takes the day's own naqd figures: the
// form's Oraliqdagi naqd kirim / chiqim equal the Kassa panel's Kirim (naqd) / Chiqim (naqd) here only
// because this fixture's window is the day; on a till they differ, hence the different words (K10). 200 000 + 1 765 750 - 685 000 = 1 280 750.
const CASH_IN = Number(moneyOfDay(TODAY).kirim.naqd);

// server: Task 5 — names match the waiters the Maosh fixtures know, so the payout panel finds them.
let unpaid: UnpaidWaiterRow[] = [
  { waiterId: 'u-waiter-botir', waiterName: 'Botir Nazarov', owed: '20000' },
  { waiterId: 'u-waiter-aziza', waiterName: 'Aziza Karimova', owed: '15000' },
];
let cashOut = Number(moneyOfDay(TODAY).chiqim.naqd);

type Stored = Omit<DayCloseDto, 'isLatest' | 'diff' | 'handedOver' | 'expected' | 'corrected' | 'countCorrected'> & { firstClose: boolean; countCorrected?: boolean };

const figures = (c: Stored) => {
  const expected = Number(c.opening) + Number(c.cashIn) - Number(c.cashOut);
  return {
    expected: String(expected),
    diff: String(Number(c.counted) - expected),
    handedOver: String(Number(c.counted) - Number(c.carryOver)),
    corrected: expected !== Number(c.expectedAtClose),
  };
};

const stored = (
  n: number,
  p: { opening: number; cashIn: number; cashOut: number; counted: number; carryOver: number; expectedAtClose: number; unpaid: number; sent: boolean },
): Stored => ({
  id: `dc-${n}`,
  day: dayKey(n),
  windowStart: daysAgo(n + 1, 23, 10),
  closedAt: daysAgo(n, 23, 10),
  closedBy: { id: 'u-admin', fullName: 'Kamola Rashidova' },
  opening: String(p.opening),
  cashIn: String(p.cashIn),
  cashOut: String(p.cashOut),
  counted: String(p.counted),
  carryOver: String(p.carryOver),
  expectedAtClose: String(p.expectedAtClose),
  unpaidServiceAtClose: String(p.unpaid),
  reportSentAt: p.sent ? daysAgo(n, 23, 11) : null,
  firstClose: false,
});

const closes = new Map<string, Stored>(
  FIRST_CLOSE
    ? []
    : [
        // Farq 0, then an expense entered after the count moved Kutilgan: Tuzatildi. (None with ?dayClose=morning.)
        ...(MORNING ? [] : [stored(1, { opening: 120000, cashIn: 190000, cashOut: 50000, counted: 260000, carryOver: 200000, expectedAtClose: 270000, unpaid: 0, sent: true })]),
        // A shortage of 20 000, the owner's report not sent yet.
        stored(2, { opening: 100000, cashIn: 130000, cashOut: 40000, counted: 170000, carryOver: 120000, expectedAtClose: 190000, unpaid: 0, sent: false }),
        // Closed with waiters' Qoldiq of 35 000 unpaid.
        stored(3, { opening: 80000, cashIn: 120000, cashOut: 100000, counted: 100000, carryOver: 100000, expectedAtClose: 100000, unpaid: 35000, sent: true }),
      ].map((c) => [c.day, c]),
);

const latestDay = () => [...closes.keys()].sort().at(-1) ?? null;
const toDto = (c: Stored): DayCloseDto => {
  const { countCorrected, ...rest } = c;
  return { ...rest, ...figures(c), countCorrected: countCorrected ?? false, isLatest: c.day === latestDay() };
};

const unpaidTotal = () => unpaid.reduce((t, r) => t + Number(r.owed), 0);

function preview(): DayClosePreview {
  const movement = CASH_IN - cashOut;
  const opening = FIRST_CLOSE ? null : OPENING;
  return {
    day: TODAY,
    closesDay: CLOSES_DAY,
    alreadyClosed: closes.has(CLOSES_DAY),
    firstClose: FIRST_CLOSE,
    windowStart: MORNING ? daysAgo(2, 23, 10) : daysAgo(1, 23, 10),
    opening: opening === null ? null : String(opening),
    cashIn: String(CASH_IN),
    cashOut: String(cashOut),
    movement: String(movement),
    expected: opening === null ? null : String(opening + movement),
    unpaidWaiters: unpaid,
    unpaidTotal: String(unpaidTotal()),
    openOrders: 1,
  };
}

export const dayCloseRoutes: RouteHandler = (path, method, body) => {
  const { base } = splitPath(path);

  // Other screens' writes that move the preview. Observed, then left to their own handlers.
  if (method === 'POST' && base === '/api/expenses' && body.paymentMethod !== 'CARD') {
    const at = typeof body.occurredAt === 'string' ? body.occurredAt : null;
    if (!at || at.slice(0, 10) >= TODAY) cashOut += Number(body.amount ?? 0);
    return null;
  }
  if (method === 'POST' && base === '/api/finance/waiter-payouts') {
    const amount = Number(body.amount ?? 0);
    if (amount > 0) cashOut += amount;
    unpaid = unpaid
      .map((r) => (r.waiterId === body.waiterId ? { ...r, owed: String(Number(r.owed) - amount) } : r))
      .filter((r) => Number(r.owed) > 0);
    return null;
  }

  if (method === 'GET' && base === '/api/day-close/current') return json(preview());

  if (method === 'GET' && base.startsWith('/api/day-close/day/')) {
    const found = closes.get(base.slice('/api/day-close/day/'.length));
    return json({ close: found ? toDto(found) : null });
  }

  if (method === 'POST' && base === '/api/day-close') {
    if (closes.has(CLOSES_DAY)) return errorJson('DAY_ALREADY_CLOSED', 'Bu kun allaqachon yopilgan', 409);
    const p = preview();
    const counted = Number(body.counted);
    const carryOver = Number(body.carryOver);
    const opening = FIRST_CLOSE ? body.opening : undefined;
    if (FIRST_CLOSE && opening === undefined) return errorJson('VALIDATION_ERROR', "Birinchi yopish: ertalab kassada bo'lgan pulni kiriting");
    if (!FIRST_CLOSE && opening !== undefined) return errorJson('VALIDATION_ERROR', 'Ertalab kassada oldingi yopishdan olinadi');
    if (carryOver > counted) return errorJson('VALIDATION_ERROR', "Ertaga qoladigan pul sanalgan puldan ko'p bo'lishi mumkin emas");
    const open = Number(opening ?? OPENING);
    const expected = open + CASH_IN - cashOut;
    if (Number(body.expectedSeen) !== expected) {
      return errorJson('DAY_CLOSE_STALE', `Kassa o'zgardi: Kutilgan endi ${String(expected).replace(/\B(?=(\d{3})+(?!\d))/g, ' ')}. Qayta tekshiring.`, 409);
    }
    const close: Stored = {
      id: `dc-${Date.now()}`,
      day: CLOSES_DAY,
      windowStart: p.windowStart,
      closedAt: new Date().toISOString(),
      closedBy: { id: 'u-owner', fullName: 'Dilshod Yusupov' },
      opening: String(open),
      cashIn: String(CASH_IN),
      cashOut: String(cashOut),
      counted: String(counted),
      carryOver: String(carryOver),
      expectedAtClose: String(expected),
      unpaidServiceAtClose: String(unpaidTotal()),
      reportSentAt: REPORT === 'SENT' ? new Date().toISOString() : null,
      firstClose: FIRST_CLOSE,
    };
    closes.set(CLOSES_DAY, close);
    return json({ close: toDto(close), report: REPORT }, 201);
  }

  // server: Task 7
  if (method === 'PATCH' && base.startsWith('/api/day-close/')) {
    const id = base.slice('/api/day-close/'.length);
    const found = [...closes.values()].find((c) => c.id === id);
    if (!found) return errorJson('NOT_FOUND', 'Yopish topilmadi', 404);
    if (found.day !== latestDay()) return errorJson('DAY_CLOSE_NOT_LATEST', 'Faqat oxirgi yopishni tuzatish mumkin', 409);
    const counted = Number(body.counted);
    const carryOver = Number(body.carryOver);
    if (carryOver > counted) return errorJson('VALIDATION_ERROR', "Ertaga qoladigan pul sanalgan puldan ko'p bo'lishi mumkin emas");
    const next: Stored = {
      ...found,
      counted: String(counted),
      carryOver: String(carryOver),
      opening: found.firstClose && body.opening !== undefined ? String(Number(body.opening)) : found.opening,
      countCorrected: true,
    };
    closes.set(found.day, next);
    return json({ close: toDto(next) });
  }

  return null;
};
