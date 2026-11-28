import { escapeHtml } from '../lib/escape-html';
import { formatDayKeyUZ, formatUZS } from '../lib/format';
import { countChangeLines, type CountFigures } from '../lib/day-close-message';
import { formatDayCorrection } from '../lib/day-correction-message';
import { auditService } from './audit.service';
import { settingsService } from './settings.service';

/**
 * Owner-facing Telegram alerts for notable business events: large
 * discount, large expense, nasiya (debt) sale, debt write-off, and ingredient
 * stock-out.
 *
 * These are PROACTIVE pushes — distinct from the pull commands and the
 * scheduled nightly digest. The owner learns about exceptions the moment they
 * happen instead of at 23:30.
 *
 * Contract:
 *  - Every method self-guards and NEVER throws into business logic, and none
 *    waits more than 5 s for Telegram (`send`). Callers run them only after
 *    their transaction commits: `void alertService.xxx(...)` right after it, or
 *    `deferAfterCommit(() => alertService.xxx(...))` inside an emit context,
 *    whose `flushAfterCommit()` runs only on commit — and awaits each alert, so
 *    that request's answer waits for it. Confirm flushes its alerts last, after
 *    the bill prints (`orderService.confirm`).
 *  - Gated by `alerts_telegram_enabled` (default ON). Amount-based alerts have
 *    their own owner-tunable thresholds in Settings. Correction messages are not
 *    alerts: they follow the owner-report switch and record a failed send.
 *  - `telegramBotService` is imported lazily to avoid a require cycle
 *    (telegram-bot → expense/debt service → alert.service → telegram-bot).
 *    Telegram delivery itself no-ops safely when the bot isn't configured.
 */

// Shared with the receipt path. `Intl.NumberFormat('uz-UZ')` used to be called
// here directly, which grouped with commas — so every owner alert disagreed
// with the bill the same money was printed on.
const money = formatUZS;

type DayCorrectionInput = Parameters<typeof formatDayCorrection>[0];

/** Boolean setting that defaults to `fallback` when the key is missing/blank. */
function boolSetting(key: string, fallback: boolean): boolean {
  const raw = settingsService.get(key);
  if (raw === undefined || raw === null || raw === '') return fallback;
  return raw === 'true';
}

/** How long a caller waits for one Telegram send. */
const SEND_WAIT_MS = 5_000;

/** True when `promise` settles within `ms`, false when the wait runs out first. */
function settlesWithin(promise: Promise<unknown>, ms: number): Promise<boolean> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(false), ms);
    const settled = () => {
      clearTimeout(timer);
      resolve(true);
    };
    promise.then(settled, settled);
  });
}

/**
 * Sends one alert, waiting at most 5 s. A confirm or an added dish waits for
 * its alerts, and the Telegram call has no timeout of its own: with Telegram
 * unreachable the till would wait until the network gave up. A send still
 * running after 5 s finishes in the background, and its error stays caught.
 */
async function send(text: string): Promise<void> {
  try {
    if (!boolSetting('alerts_telegram_enabled', true)) return;
    const { telegramBotService } = await import('./telegram-bot.service');
    const delivery = telegramBotService.sendMessage(text).catch((error: unknown) => {
      console.error('[alert] send failed:', error);
    });
    if (!(await settlesWithin(delivery, SEND_WAIT_MS))) {
      console.warn(`[alert] Telegram did not answer in ${SEND_WAIT_MS / 1000} s; the alert goes on in the background`);
    }
  } catch (error) {
    console.error('[alert] send failed:', error);
  }
}

/** Which correction a message is about, so a send that does not reach the owner is recorded against it. */
export type CorrectionRecord = { auditId: string; userId: string };

/**
 * A correction of money is not an optional alert: only the owner turning his report off
 * (`daily_report_telegram_enabled` = 'false') stops it, never `alerts_telegram_enabled`. Without
 * Telegram configured the send answers BOT_OFF and is recorded like any other that did not arrive.
 */
function ownerReportOn(): boolean {
  return settingsService.get('daily_report_telegram_enabled') !== 'false';
}

/**
 * Sends a correction message, waiting at most 5 s like `send`, and consumes what Telegram answered:
 * anything but SENT (even one that answers after the wait) writes one REPORT_SEND_FAILED row with
 * entityType `CorrectionMessage` and the correction's audit id, which the next day report counts.
 * Never throws; nothing waits on the record.
 */
async function sendCorrection(text: string, tradingDay: string, record?: CorrectionRecord): Promise<void> {
  try {
    if (!ownerReportOn()) return;
    const { telegramBotService } = await import('./telegram-bot.service');
    const delivery = telegramBotService
      .sendMessage(text)
      .catch((error: unknown) => {
        console.error('[alert] send failed:', error);
        return 'FAILED' as const;
      })
      .then(async (result) => {
        if (result === 'SENT' || !record) return;
        try {
          await auditService.log({
            userId: record.userId,
            action: 'REPORT_SEND_FAILED',
            entityType: 'CorrectionMessage',
            entityId: record.auditId,
            metadata: { kind: 'correction', tradingDay, channel: 'telegram', reason: result === 'BOT_OFF' ? 'bot_off' : 'telegram_failed' },
          });
        } catch (error) {
          console.error('[alert] the failed correction message was not recorded:', error);
        }
      });
    if (!(await settlesWithin(delivery, SEND_WAIT_MS))) {
      console.warn(`[alert] Telegram did not answer in ${SEND_WAIT_MS / 1000} s; the correction message goes on in the background`);
    }
  } catch (error) {
    console.error('[alert] send failed:', error);
  }
}

export const alertService = {
  /**
   * Discount applied at confirm, alerts only when >= alert_discount_threshold.
   * The discount has no cap (money rules D3), so this is its control: it says
   * why, and who gave it (§3.8).
   */
  async largeDiscount(p: {
    orderNumber: string;
    discount: number;
    total: number;
    waiterName: string | null;
    reason: string | null;
    givenBy: string | null;
  }): Promise<void> {
    const threshold = settingsService.getInt('alert_discount_threshold', 50_000);
    if (p.discount <= 0 || p.discount < threshold) return;
    const lines = [
      `🏷 <b>Katta chegirma qo'llanildi</b>`,
      `Buyurtma #${p.orderNumber}`,
      `Chegirma: <b>${money(p.discount)}</b> so'm  (jami: ${money(p.total)} so'm)`,
    ];
    if (p.reason) lines.push(`Sabab: ${escapeHtml(p.reason)}`);
    if (p.givenBy) lines.push(`Bergan: ${escapeHtml(p.givenBy)}`);
    if (p.waiterName) lines.push(`Ofitsiant: ${escapeHtml(p.waiterName)}`);
    await send(lines.join('\n'));
  },

  /** A bill was closed with a DEBT (nasiya) payment. Always alerts. */
  async debtSale(p: {
    orderNumber: string;
    debtorName: string;
    amount: string | number;
  }): Promise<void> {
    await send(
      `📝 <b>Nasiyaga sotildi</b>\n` +
        `Buyurtma #${p.orderNumber}\n` +
        `Qarzdor: <b>${escapeHtml(p.debtorName)}</b>\n` +
        `Summa: <b>${money(p.amount)}</b> so'm`,
    );
  },

  /**
   * An open debt was written off (forgiven / lost). Always alerts, and names
   * who did it (money rules D14).
   */
  async debtWriteOff(p: {
    debtorName: string;
    amount: string | number;
    reason: string;
    actorName?: string | null;
  }): Promise<void> {
    const who = p.actorName ? `\nKim: ${escapeHtml(p.actorName)}` : '';
    await send(
      `❌ <b>Qarz hisobdan chiqarildi</b>\n` +
        `Qarzdor: <b>${escapeHtml(p.debtorName)}</b>\n` +
        `Summa: <b>${money(p.amount)}</b> so'm\n` +
        `Sabab: ${escapeHtml(p.reason)}${who}`,
    );
  },

  /**
   * An avans was written off: what never came back is that day's loss
   * (money rules D14). Always alerts, and names who did it.
   */
  async avansWriteOff(p: {
    reason: string;
    amount: string | number;
    writeOffReason: string;
    actorName?: string | null;
  }): Promise<void> {
    const who = p.actorName ? `\nKim: ${escapeHtml(p.actorName)}` : '';
    await send(
      `❌ <b>Avans hisobdan chiqarildi</b>\n` +
        `${escapeHtml(p.reason)}: <b>${money(p.amount)}</b> so'm\n` +
        `Sabab: ${escapeHtml(p.writeOffReason)}${who}`,
    );
  },

  /** A manual expense was recorded, alerts only when >= alert_expense_threshold. */
  async largeExpense(p: {
    reason: string;
    amount: string | number;
    categoryName: string | null;
  }): Promise<void> {
    const threshold = settingsService.getInt('alert_expense_threshold', 500_000);
    if (Number(p.amount) < threshold) return;
    const cat = p.categoryName ? `\nTurkum: ${escapeHtml(p.categoryName)}` : '';
    await send(
      `💸 <b>Katta chiqim kiritildi</b>\n` +
        `${escapeHtml(p.reason)} — <b>${money(p.amount)}</b> so'm${cat}`,
    );
  },

  /**
   * A past trading day was corrected (money rules D13). Sent whenever the owner's report is on,
   * whatever the alerts switch says; a send that fails is recorded against `record`. The caller awaits it.
   */
  async dayCorrected(m: DayCorrectionInput, record?: CorrectionRecord): Promise<void> {
    await sendCorrection(formatDayCorrection(m), m.tradingDay, record);
  },

  /** The latest close's count was corrected (money rules D12). Sent and recorded as `dayCorrected`. */
  async dayCloseCorrected(p: { day: string; who: string; before: CountFigures; after: CountFigures }, record?: CorrectionRecord): Promise<void> {
    const lines = [
      `<b>Kun yopilishi tuzatildi</b> — ${formatDayKeyUZ(p.day)}`,
      `Kim: ${escapeHtml(p.who)}`,
      ...countChangeLines(p.before, p.after),
    ];
    await sendCorrection(lines.join('\n'), p.day, record);
  },

  /** A sale drove an item's counted stock to zero. Gated by alert_low_stock_enabled. */
  async itemStockOut(p: { itemName: string }): Promise<void> {
    if (!boolSetting('alert_low_stock_enabled', true)) return;
    await send(
      `📦 <b>Taom tugadi</b>\n` +
        `<b>${escapeHtml(p.itemName)}</b> — qoldiq 0`,
    );
  },
};
