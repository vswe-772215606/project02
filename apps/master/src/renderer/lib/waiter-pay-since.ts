/**
 * The Sozlamalar field for `waiter_pay_since`, the trading day Qoldiq counts from. Same rule as
 * the server (`settings.service.ts`): a real "YYYY-MM-DD" day, not after today's trading day.
 */
export const WAITER_PAY_SINCE_LABEL = 'Ofitsiant haqi hisobi boshlanadigan kun';
export const WAITER_PAY_SINCE_NOTE =
  "Shu kundan boshlab ishlangan xizmat haqi va berilgan pul hisoblanadi. Oldingi kunlar to'langan deb olinadi.";

function isDayKey(key: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(key)) return false;
  const ms = Date.parse(`${key}T00:00:00.000Z`);
  return Number.isFinite(ms) && new Date(ms).toISOString().slice(0, 10) === key;
}

/** Uzbek reason the value cannot be saved, or null when it can. `today` is the trading-day key. */
export function waiterPaySinceError(value: string, today: string): string | null {
  if (!isDayKey(value)) return "Sana noto'g'ri";
  if (value > today) return "Boshlanish kuni kelajakda bo'lishi mumkin emas";
  return null;
}
