import { UserRole } from '@prisma/client';
import { settingRepo } from '../repositories/setting.repo';
import { userRepo } from '../repositories/user.repo';
import { auditService } from './audit.service';
import { reportsService } from './reports.service';
import { settingsService } from './settings.service';
import { telegramBotService } from './telegram-bot.service';
import {
  clockToTradingMinutes,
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

function formatMoney(value: string) {
  return new Intl.NumberFormat('uz-UZ', {
    maximumFractionDigits: 0,
  }).format(Number(value));
}

async function getOwnerUserId(): Promise<string | null> {
  const owners = await userRepo.findByRole(UserRole.OWNER);
  return owners.find((user) => user.isActive)?.id ?? null;
}

export const financeReportService = {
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

    try {
      await telegramBotService.sendMessage(message);
    } catch (error) {
      await auditService.log({
        userId: ownerUserId,
        action: 'REPORT_SEND_FAILED',
        entityType: 'Report',
        metadata: {
          date: reportDayKey,
          reason: error instanceof Error ? error.message : 'Unknown error',
        },
      });
      throw error;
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

    try {
      await telegramBotService.sendMessage(message);
    } catch (error) {
      await auditService.log({
        userId: ownerUserId,
        action: 'REPORT_SEND_FAILED',
        entityType: 'Report',
        metadata: {
          period: key,
          kind: 'monthly',
          reason: error instanceof Error ? error.message : 'Unknown error',
        },
      });
      throw error;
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
