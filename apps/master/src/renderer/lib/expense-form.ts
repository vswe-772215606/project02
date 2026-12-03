/**
 * Decisions of the Chiqimlar form and of the undo (money rules D13, D15, D23), kept pure so
 * they are tested without a browser. The server is the authority on what a day is; this only
 * decides what to ASK for and what to SHOW. "Today" comes from the caller (`tradingDayKey`,
 * 05:00 cut-off), never from the browser's calendar date.
 */
import { parseSom } from './som-input';
import { shiftDayKey } from './trading-day';

/** Xarajat, Mahsulot xaridi, or Egasi oldi (cash the owner took: leaves the till, never reduces profit). */
export type ExpenseKind = 'OPERATING' | 'FOOD_PURCHASE' | 'OWNER_DRAW';
export type ExpenseDay = { type: 'today' } | { type: 'past'; day: string | null };
export type ExpenseBody = {
  amount: number;
  reason: string;
  note?: string;
  kind: ExpenseKind;
  repayable: boolean;
  paymentMethod?: 'CASH' | 'CARD';
  occurredAt?: string;
  correction?: true;
};

const SOM_MESSAGES: Record<string, string> = {
  "Summa butun so'mda bo'lishi kerak": "Summa butun so'm bo'lsin",
  "Summa 0 dan katta bo'lishi kerak": "Summa 0 dan katta bo'lsin",
};

/** The day before `today`: the latest day a correction can name. Pure key arithmetic. */
export function latestCorrectableDay(today: string): string {
  return shiftDayKey(today, -1);
}

/** The day picked on the form, or null for today / nothing picked yet. */
export function pickedDay(day: ExpenseDay): string | null {
  return day.type === 'past' ? day.day : null;
}

/** "2026-09-30" -> "30.09.2026", straight from the key. */
export function formatDayKey(key: string): string {
  const [y, m, d] = key.split('-');
  return `${d}.${m}.${y}`;
}

/** The owed-tone sentence under the day picker. */
export function correctionNotice(day: string | null): string {
  if (!day) return "O'tgan kunni tuzatish. Kunni tanlang.";
  return `O'tgan kunni tuzatish: ${formatDayKey(day)} kunining foydasi qayta hisoblanadi va egasiga Telegram xabar boradi.`;
}

export function buildExpenseBody(f: {
  amount: string;
  reason: string;
  note: string;
  /** Null until the admin picks one: the form has no default kind (see `KIND_NOT_PICKED`). */
  kind: ExpenseKind | null;
  repayable: boolean;
  paymentMethod?: 'CASH' | 'CARD';
  day: ExpenseDay;
  today: string;
}): { ok: true; body: ExpenseBody; correctionDay: string | null } | { ok: false; error: string } {
  const reason = f.reason.trim();
  if (!f.amount.trim() || !reason) return { ok: false, error: "Summa va sababni to'ldiring" };
  if (f.kind === null) return { ok: false, error: KIND_NOT_PICKED };
  const parsed = parseSom(f.amount, { allowZero: false });
  if (!parsed.ok) return { ok: false, error: SOM_MESSAGES[parsed.message] ?? parsed.message };
  if (reason.length < 3) return { ok: false, error: 'Sababni kamida 3 harf bilan yozing' };

  const body: ExpenseBody = {
    amount: parsed.value,
    reason,
    kind: f.kind,
    repayable: f.kind === 'OPERATING' ? f.repayable : false,
  };
  const note = f.note.trim();
  if (note) body.note = note;
  if (f.paymentMethod) body.paymentMethod = f.paymentMethod;

  if (f.day.type === 'today') return { ok: true, body, correctionDay: null };
  const day = f.day.day;
  if (!day) return { ok: false, error: 'Qaysi kunni tuzatayotganingizni tanlang' };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || day >= f.today) {
    return { ok: false, error: "O'tgan kunni tanlang: bugun yoki kelgusi kun tuzatish emas" };
  }
  // Noon in Tashkent sits inside the trading day whatever the 05:00 cut-off.
  body.occurredAt = new Date(`${day}T12:00:00+05:00`).toISOString();
  body.correction = true;
  return { ok: true, body, correctionDay: day };
}

type UndoItem = {
  status: 'ACTIVE' | 'REVERSED' | 'REVERSAL';
  repayable: boolean;
  tradingDay: string;
  /** The server's answer: undoing this row now needs the correction flag. Optional only for an old server. */
  needsCorrection?: boolean;
};

/** What an undo corrects: a past day, today's counted window, or nothing (a plain undo). */
export type UndoCorrection = { kind: 'past' | 'counted'; day: string } | null;

/**
 * The server decides whether the undo is a correction (`needsCorrection`, one rule on the server).
 * The date comparison below runs ONLY when that field is absent (an older server); it never
 * overrides the field.
 */
export function undoChoice(item: UndoItem, today: string): { allowed: false } | { allowed: true; correction: UndoCorrection } {
  if (item.status !== 'ACTIVE' || item.repayable) return { allowed: false };
  const needs = item.needsCorrection ?? item.tradingDay < today;
  if (!needs) return { allowed: true, correction: null };
  return { allowed: true, correction: { kind: item.tradingDay < today ? 'past' : 'counted', day: item.tradingDay } };
}

/** The words of the undo dialog and whether its request carries `correction: true`. */
export function undoWording(c: UndoCorrection): { notice: string | null; button: string; flag: boolean } {
  if (!c) return { notice: null, button: 'Bekor qilish', flag: false };
  const notice = c.kind === 'past'
    ? `Bu ${formatDayKey(c.day)} kunini tuzatadi: o'sha kunning foydasi qayta hisoblanadi va egasiga xabar boradi.`
    : "Bu yozuv bugungi kassa sanog'idan oldin kiritilgan. Bekor qilish tuzatish sifatida yoziladi va egasiga xabar boradi.";
  return { notice, button: 'Tuzatib bekor qilish', flag: true };
}

/**
 * The dialog's state after an undo was refused. A plain undo answered `PAST_DAY_NEEDS_CORRECTION`
 * (a count happened while the dialog was open) becomes a correction the admin confirms again;
 * anything else keeps the state and shows the message.
 */
export function afterUndoRefusal(
  current: UndoCorrection,
  tradingDay: string,
  err: { code?: string; message?: string },
): { correction: UndoCorrection; message: string | null } {
  if (err.code === 'PAST_DAY_NEEDS_CORRECTION' && current === null) {
    return { correction: { kind: 'counted', day: tradingDay }, message: null };
  }
  return { correction: current, message: err.message || "Chiqimni bekor qilib bo'lmadi" };
}

/** A Keldi payment is the expense a stock entry points at: the server says so (`isKeldi`), the reason text does not count. */
export function isKeldiPayment(item: { isKeldi: boolean }): boolean {
  return item.isKeldi;
}

/**
 * The form opens with no kind chosen. It used to open on Xarajat, and food bought at the bazaar was
 * saved as Xarajat by whoever did not look at the row: profit then lost that money twice, once here
 * and once as the tan narx of the dishes sold.
 */
export const KIND_NOT_PICKED = 'Chiqim turini tanlang: Xarajat, Mahsulot xaridi yoki Egasi oldi';

export const EXPENSE_HINTS = {
  pick: "Xarajat: gaz, oylik, ijara. Mahsulot xaridi: go'sht, non, sabzavot. Egasi oldi: egasi kassadan olgan pul.",
  food: 'Kassadan chiqadi, foydadan ikkinchi marta ayrilmaydi',
  owner: 'Kassadan chiqadi, xarajat emas: foydani kamaytirmaydi',
  card: 'Karta: kassadan chiqmaydi, foydani kamaytiradi',
  repayable: "Avans, zalog, vaqtinchalik qarz — keyinroq qaytgan avans yoki yo'qotish belgilanadi.",
} as const;

function kindHint(kind: ExpenseKind | null): string | null {
  if (kind === null) return EXPENSE_HINTS.pick;
  if (kind === 'FOOD_PURCHASE') return EXPENSE_HINTS.food;
  if (kind === 'OWNER_DRAW') return EXPENSE_HINTS.owner;
  return null;
}

export type ExpenseFormRowId = 'day' | 'amount' | 'reason' | 'note' | 'kind' | 'method' | 'repayable';

/**
 * Which rows the create form shows, top to bottom, and the one-line hint under each (null = none).
 * The hint appears only for the non-default choice. When the day is a past one, `correction` is
 * true: the date input and the owner notice are drawn outside the scrolling rows, directly above
 * the footer, so they are always in view next to the save button.
 */
export function expenseFormLayout(f: {
  kind: ExpenseKind | null;
  method: 'CASH' | 'CARD';
  day: ExpenseDay;
  repayable: boolean;
}): { rows: Array<{ id: ExpenseFormRowId; hint: string | null }>; correction: boolean } {
  const rows: Array<{ id: ExpenseFormRowId; hint: string | null }> = [
    { id: 'day', hint: null },
    { id: 'amount', hint: null },
    { id: 'reason', hint: null },
    { id: 'note', hint: null },
    { id: 'kind', hint: kindHint(f.kind) },
    { id: 'method', hint: f.method === 'CARD' ? EXPENSE_HINTS.card : null },
  ];
  if (f.kind === 'OPERATING') rows.push({ id: 'repayable', hint: f.repayable ? EXPENSE_HINTS.repayable : null });
  return { rows, correction: f.day.type === 'past' };
}
