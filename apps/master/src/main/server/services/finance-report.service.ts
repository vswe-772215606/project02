import { UserRole } from '@prisma/client';
import { closeBlockLines } from '../lib/day-close-message';
import { formatDateTimeUZ } from '../lib/format';
import { createSerialRunner } from '../lib/serial-runner';
import { within } from '../lib/within';
import { dayCloseRepo } from '../repositories/dayClose.repo';
import { settingRepo } from '../repositories/setting.repo';
import { userRepo } from '../repositories/user.repo';
import { auditService } from './audit.service';
import { dayCloseService } from './day-close.service';
import { reportsService } from './reports.service';
import { settingsService } from './settings.service';
import { telegramBotService, type DeliveryResult } from './telegram-bot.service';
import {
  clockToTradingMinutes,
  shiftTradingDay,
  tradingMinutes,
  tradingDayOf,
  tradingDayStart,
  tradingMonthOf,
  tradingMonthRange,
} from '../lib/time';

function previousMonthKey(now: Date): string {
  // Walk back from the start of THIS trading month by one millisecond: that is
  // the previous trading month's last instant.
  return tradingMonthOf(new Date(tradingMonthRange(tradingMonthOf(now)).start.getTime() - 1));
}

function previousMonthBounds(now: Date): { start: Date; key: string } {
  const key = previousMonthKey(now);
  const { start } = tradingMonthRange(key);
  return { start, key };
}

async function getOwnerUserId(): Promise<string | null> {
  const owners = await userRepo.findByRole(UserRole.OWNER);
  return owners.find((user) => user.isActive)?.id ?? null;
}

/** What the close's HTTP response says about the owner's report. */
export type CloseReportOutcome = DeliveryResult | 'OFF' | 'PENDING';

/** One owner report at a time: the close and the 05:00 run must never send the same day twice. */
const serial = createSerialRunner();

type ReportKind = 'closed' | 'late' | 'unclosed';
type DayCloseRow = NonNullable<Awaited<ReturnType<typeof dayCloseRepo.findById>>>;

/**
 * The audit row of one report send. REPORT_SENT only when Telegram accepted
 * it. BOT_OFF is logged only when a person's action asked for the send
 * (`logBotOff`): the scheduler would otherwise log it every minute while the bot starts.
 */
async function logDelivery(date: string, kind: ReportKind, result: DeliveryResult, logBotOff: boolean): Promise<void> {
  if (result === 'BOT_OFF' && !logBotOff) return;
  const userId = await getOwnerUserId();
  if (!userId) return;
  await auditService.log({
    userId,
    action: result === 'SENT' ? 'REPORT_SENT' : 'REPORT_SEND_FAILED',
    entityType: 'Report',
    metadata: result === 'SENT'
      ? { date, kind, channel: 'telegram' }
      : { date, kind, channel: 'telegram', reason: result === 'BOT_OFF' ? 'bot_off' : 'telegram_failed' },
  });
}

/** The trading day's report (P3's message, read from the ledger) for a day key. */
async function dayReportText(day: string): Promise<string> {
  const anchor = tradingDayStart(day);
  return telegramBotService.formatReportMessage(anchor, await reportsService.daily(anchor));
}

/** The close block, its figures read live from the ledger and the stored close row. */
async function closeBlockText(c: DayCloseRow): Promise<string> {
  const f = await dayCloseService.figures(c);
  // The previous count was made before yesterday: a day between them was never closed.
  const windowFrom = tradingDayOf(c.windowStart) < shiftTradingDay(c.day, -1)
    ? `${formatDateTimeUZ(c.windowStart)} — ${formatDateTimeUZ(c.closedAt)}`
    : null;
  return closeBlockLines({
    closedAt: formatDateTimeUZ(c.closedAt).slice(11),
    closedBy: c.closedBy.fullName,
    windowFrom,
    opening: Number(c.opening),
    cashIn: f.cashIn,
    cashOut: f.cashOut,
    expected: f.expected,
    counted: Number(c.counted),
    diff: f.diff,
    carryOver: Number(c.carryOver),
    handedOver: f.handedOver,
    unpaidService: Number(c.unpaidServiceAtClose),
  }).join('\n');
}

async function closeReportText(c: DayCloseRow, header?: string): Promise<string> {
  const parts = [await dayReportText(c.day), '', await closeBlockText(c)];
  return (header ? [header, '', ...parts] : parts).join('\n');
}

/** Sends a close's report and stamps it sent only when Telegram accepted it. Call inside `serial`. */
async function sendCloseReportNow(c: DayCloseRow, logBotOff: boolean): Promise<DeliveryResult> {
  const result = await telegramBotService.sendMessage(await closeReportText(c));
  await logDelivery(c.day, 'closed', result, logBotOff);
  if (result === 'SENT') await dayCloseRepo.markReportSent(c.id, new Date());
  return result;
}

export const financeReportService = {
  /** D21: on once Telegram is configured, unless the owner turned it off. */
  ownerDayReportEnabled(): boolean {
    if (!settingsService.get('telegram_bot_token') || !settingsService.get('owner_telegram_chat_id')) return false;
    return settingsService.get('daily_report_telegram_enabled') !== 'false';
  },

  /** The close's report, once. A report already sent answers SENT without sending again. */
  sendCloseReport(closeId: string): Promise<DeliveryResult | 'OFF'> {
    return serial(async () => {
      if (!this.ownerDayReportEnabled()) return 'OFF';
      const c = await dayCloseRepo.findById(closeId);
      if (!c) return 'OFF';
      if (c.reportSentAt) return 'SENT';
      return sendCloseReportNow(c, true);
    });
  },

  /**
   * Called by the close after its transaction committed. Waits at most 5 s (a
   * slower send keeps running and still stamps reportSentAt) and never throws:
   * a failed send never fails the close.
   */
  async reportAfterClose(closeId: string): Promise<CloseReportOutcome> {
    try {
      return await within(this.sendCloseReport(closeId), 5_000);
    } catch (error) {
      console.error('[report] close report failed:', error);
      return 'FAILED';
    }
  },

  shouldSendDailyTelegram(now = new Date()) {
    if (!settingsService.getBool('daily_report_telegram_enabled')) {
      return false;
    }

    const timeSetting = settingsService.get('daily_report_telegram_time') || '23:30';
    const parts = timeSetting.split(':').map((part) => parseInt(part, 10));
    const hh = parts[0];
    const mm = parts[1];
    if (hh === undefined || mm === undefined || !Number.isFinite(hh) || !Number.isFinite(mm)) {
      return false;
    }

    // 23:30 on the trading day (money rules D11), for that trading day. No
    // catch-up after midnight: a report the till missed at 23:30 is not sent
    // between 00:00 and 05:00. P5 replaces this trigger (D21).
    const nowMinutes = tradingMinutes(now);
    const targetMinutes = clockToTradingMinutes(hh, mm);
    const midnight = clockToTradingMinutes(0, 0);
    return nowMinutes >= targetMinutes && (targetMinutes >= midnight || nowMinutes < midnight);
  },

  async sendDailyTelegramSummary(date = new Date()) {
    const ownerUserId = await getOwnerUserId();
    if (!ownerUserId) {
      return;
    }

    const chatId = settingsService.get('owner_telegram_chat_id') || '';
    const botToken = settingsService.get('telegram_bot_token') || '';
    // Anchor the report to the Tashkent day that contains `date` so the
    // idempotency key and audit metadata never drift across UTC midnight.
    const reportDayKey = tradingDayOf(date);
    const reportDayAnchor = tradingDayStart(reportDayKey);
    if (!chatId || !botToken) {
      await auditService.log({
        userId: ownerUserId,
        action: 'REPORT_SEND_FAILED',
        entityType: 'Setting',
        metadata: {
          date: reportDayKey,
          reason: 'missing_telegram_config',
        },
      });
      return;
    }

    const report = await reportsService.daily(reportDayAnchor);
    const message = telegramBotService.formatReportMessage(reportDayAnchor, report);

    // Marked sent only when Telegram accepted it; otherwise the next minute tries again.
    const result = await telegramBotService.sendMessage(message);
    if (result !== 'SENT') {
      await auditService.log({
        userId: ownerUserId,
        action: 'REPORT_SEND_FAILED',
        entityType: 'Report',
        metadata: { date: reportDayKey, reason: result === 'BOT_OFF' ? 'bot_off' : 'telegram_failed' },
      });
      return;
    }

    await settingRepo.upsert('daily_report_last_sent_date', reportDayKey);

    await auditService.log({
      userId: ownerUserId,
      action: 'REPORT_SENT',
      entityType: 'Report',
      metadata: {
        date: reportDayKey,
        channel: 'telegram',
      },
    });
  },

  async runScheduledDailyTelegram(now = new Date()) {
    if (!this.shouldSendDailyTelegram(now)) {
      return;
    }

    const reportDate = tradingDayOf(now);
    const lastSent = settingsService.get('daily_report_last_sent_date');
    if (lastSent === reportDate) {
      return;
    }

    await this.sendDailyTelegramSummary(now);
    await settingsService.loadAll();
  },

  // ─────────── Monthly ───────────

  /**
   * On day 1 of the month, once the configured time has passed, send the
   * previous month's owner P&L. Idempotent via monthly_report_last_sent_month.
   */
  shouldSendMonthlyTelegram(now = new Date()) {
    if (!settingsService.getBool('monthly_report_telegram_enabled')) {
      return false;
    }
    // Only on Tashkent day 1 of the month.
    if (!tradingDayOf(now).endsWith('-01')) {
      return false;
    }
    const timeSetting = settingsService.get('monthly_report_telegram_time') || '09:00';
    const parts = timeSetting.split(':').map((part) => parseInt(part, 10));
    const hh = parts[0];
    const mm = parts[1];
    if (hh === undefined || mm === undefined || !Number.isFinite(hh) || !Number.isFinite(mm)) {
      return false;
    }
    // On the trading clock (D11): trading day 1 runs 05:00 on the 1st to 05:00 on the 2nd.
    return tradingMinutes(now) >= clockToTradingMinutes(hh, mm);
  },

  async sendMonthlyTelegramSummary(now = new Date()) {
    const ownerUserId = await getOwnerUserId();
    if (!ownerUserId) return;

    const chatId = settingsService.get('owner_telegram_chat_id') || '';
    const botToken = settingsService.get('telegram_bot_token') || '';
    if (!chatId || !botToken) {
      const { key } = previousMonthBounds(now);
      await auditService.log({
        userId: ownerUserId,
        action: 'REPORT_SEND_FAILED',
        entityType: 'Setting',
        metadata: { period: key, kind: 'monthly', reason: 'missing_telegram_config' },
      });
      return;
    }

    const { start, key } = previousMonthBounds(now);
    const report = await reportsService.monthly(start);
    const message = telegramBotService.formatMonthlyMessage(report);

    // Marked sent only when Telegram accepted it; BOT_OFF and FAILED leave the
    // month unsent, so the next minute tries again.
    const result = await telegramBotService.sendMessage(message);
    if (result !== 'SENT') {
      await auditService.log({
        userId: ownerUserId,
        action: 'REPORT_SEND_FAILED',
        entityType: 'Report',
        metadata: { period: key, kind: 'monthly', reason: result === 'BOT_OFF' ? 'bot_off' : 'telegram_failed' },
      });
      return;
    }

    await settingRepo.upsert('monthly_report_last_sent_month', key);

    await auditService.log({
      userId: ownerUserId,
      action: 'REPORT_SENT',
      entityType: 'Report',
      metadata: { period: key, kind: 'monthly', channel: 'telegram' },
    });
  },

  async runScheduledMonthlyTelegram(now = new Date()) {
    if (!this.shouldSendMonthlyTelegram(now)) {
      return;
    }
    const { key } = previousMonthBounds(now);
    const lastSent = settingsService.get('monthly_report_last_sent_month');
    if (lastSent === key) {
      return;
    }
    await this.sendMonthlyTelegramSummary(now);
    await settingsService.loadAll();
  },
};
