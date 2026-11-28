/**
 * Decisions of the Chiqimlar form and of the undo (money rules D13, D15, D23), kept pure so
 * they are tested without a browser. The server is the authority on what a day is; this only
 * decides what to ASK for and what to SHOW. "Today" comes from the caller (`tradingDayKey`,
 * 05:00 cut-off), never from the browser's calendar date.
 */
import { parseSom } from './som-input';
import { shiftDayKey } from './trading-day';

export type ExpenseKind = 'OPERATING' | 'FOOD_PURCHASE';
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
  kind: ExpenseKind;
  repayable: boolean;
  paymentMethod?: 'CASH' | 'CARD';
  day: ExpenseDay;
  today: string;
}): { ok: true; body: ExpenseBody; correctionDay: string | null } | { ok: false; error: string } {
  const reason = f.reason.trim();
  if (!f.amount.trim() || !reason) return { ok: false, error: "Summa va sababni to'ldiring" };
  const parsed = parseSom(f.amount, { allowZero: false });
  if (!parsed.ok) return { ok: false, error: SOM_MESSAGES[parsed.message] ?? parsed.message };
  if (reason.length < 3) return { ok: false, error: 'Sababni kamida 3 harf bilan yozing' };

  const body: ExpenseBody = {
    amount: parsed.value,
    reason,
    kind: f.kind,
    repayable: f.kind === 'FOOD_PURCHASE' ? false : f.repayable,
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

type UndoItem = { status: 'ACTIVE' | 'REVERSED' | 'REVERSAL'; repayable: boolean; tradingDay: string };

export function undoChoice(item: UndoItem, today: string): { allowed: false } | { allowed: true; correctionDay: string | null } {
  if (item.status !== 'ACTIVE' || item.repayable) return { allowed: false };
  return { allowed: true, correctionDay: item.tradingDay < today ? item.tradingDay : null };
}

/** A Keldi payment is the Mahsulot xaridi the Keldi flow wrote ("Keldi: <dish>"). */
export function isKeldiPayment(item: { isFoodPurchase: boolean; reason: string }): boolean {
  return item.isFoodPurchase && item.reason.startsWith('Keldi: ');
}
