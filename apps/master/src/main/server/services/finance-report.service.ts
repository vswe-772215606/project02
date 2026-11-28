import { UserRole } from '@prisma/client';
import { reportDaysDue } from '../lib/day-close';
import { afterCountLines, closeBlockLines, correctionLines, LATE_CHANGE_HEADER, LATE_SENT_HEADER, REPLACED_HEADER, UNCLOSED_HEADER } from '../lib/day-close-message';
import { formatDateTimeUZ, formatDayMonthTimeUZ } from '../lib/format';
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
  tradingDayRange,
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

/** `day`: a due day's report, whichever kind, that could not go because the bot is off. */
type ReportKind = 'closed' | 'late' | 'unclosed' | 'day';
type DayCloseRow = NonNullable<Awaited<ReturnType<typeof dayCloseRepo.findById>>>;

/**
 * The audit row of one report send. REPORT_SENT only when Telegram accepted
 * it. BOT_OFF is logged only when a person's action asked for the send
 * (`logBotOff`): the scheduler would otherwise log it every minute while the bot starts.
 */
async function logDelivery(date: string, kind: ReportKind, result: DeliveryResult, logBotOff: boolean): Promise<void> {
  if (result === 'BOT_OFF' && !logBotOff) return;
  // The audit row is a record, not a gate: Telegram may already have the report, so a failed
  // insert must never throw into the caller and get the report sent a second time.
  try {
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
  } catch (error) {
    console.error('[report] audit row not written:', error);
  }
}

const SEND_LIMIT_MS = 30_000;

/**
 * Sends one owner message with a 30 s limit, so a hung Telegram call cannot hold the queue.
 * At the limit the outcome is FAILED (nothing is stamped; the retry rules apply). The call keeps
 * running: if it is accepted AFTER that, `whenSentLate` records it (stamp + audit), so the retry
 * does not send a duplicate. A late refusal changes nothing.
 */
async function sendWithin(text: string, whenSentLate: () => Promise<void>): Promise<DeliveryResult> {
  const call = telegramBotService.sendMessage(text);
  const result = await within(call, SEND_LIMIT_MS);
  if (result !== 'PENDING') return result;
  void call.then(
    async (late) => {
      if (late !== 'SENT') return;
      try {
        await whenSentLate();
      } catch (error) {
        console.error('[report] late send could not be recorded:', error);
      }
    },
    () => undefined, // a late failure is the same as a refusal; within() logs it
  );
  return 'FAILED';
}

/** The trading day's report (P3's message, read from the ledger) for a day key. */
async function dayReportText(day: string): Promise<string> {
  const anchor = tradingDayStart(day);
  const { start, end } = tradingDayRange(day);
  const span = `Savdo kuni: ${formatDayMonthTimeUZ(start)} — ${formatDayMonthTimeUZ(end)}`;
  // K4: the corrections made in the day, and how many of their messages did not reach the owner.
  const corrections = correctionLines(await dayCloseRepo.correctionTally(start, end));
  return [span, telegramBotService.formatReportMessage(anchor, await reportsService.daily(anchor)), ...corrections].join('\n');
}

/** The close block, its figures read live from the ledger and the stored close row. */
async function closeBlockText(c: DayCloseRow): Promise<string> {
  const f = await dayCloseService.figures(c);
  return closeBlockLines({
    closedAt: formatDateTimeUZ(c.closedAt).slice(11),
    closedBy: c.closedBy.fullName,
    span: `${formatDayMonthTimeUZ(c.windowStart)} — ${formatDayMonthTimeUZ(c.closedAt)}`,
    expectedAtClose: f.corrected ? Number(c.expectedAtClose) : null,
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

async function closeReportText(c: DayCloseRow): Promise<string> {
  return [await dayReportText(c.day), '', await closeBlockText(c)].join('\n');
}

/**
 * Sends a close's report and stamps it sent only when Telegram accepted it. Call inside `serial`.
 * `text` replaces the plain close report (a late first report, K5).
 */
async function sendCloseReportNow(c: DayCloseRow, logBotOff: boolean, text?: string): Promise<DeliveryResult> {
  const result = await sendWithin(text ?? (await closeReportText(c)), async () => {
    await dayCloseRepo.markReportSent(c.id, new Date());
    await logDelivery(c.day, 'closed', 'SENT', false);
  });
  if (result === 'SENT') await dayCloseRepo.markReportSent(c.id, new Date()); // stamp first: the audit row never decides it
  await logDelivery(c.day, 'closed', result, logBotOff);
  return result;
}

type Ledger = Awaited<ReturnType<typeof reportsService.ledgerForRange>>;

/**
 * The 05:00 update of a day already reported: it is a second full report, so it says so,
 * then the day, then what moved after the count (read from the ledger of [closedAt, day end)), then the close.
 */
async function lateReportText(c: DayCloseRow, after: Ledger, headers: string[] = [REPLACED_HEADER, LATE_CHANGE_HEADER]): Promise<string> {
  const block = afterCountLines({
    from: formatDateTimeUZ(c.closedAt).slice(11),
    kirimNaqd: after.money.kirim.naqd,
    kirimKarta: after.money.kirim.karta,
    chiqimNaqd: after.money.chiqim.naqd,
    closedCount: after.sales.closedCount,
  });
  return [...headers, '', await dayReportText(c.day), '', ...block, '', await closeBlockText(c)].join('\n');
}

/** A closed bill, or any money in or out: the ledger has something to tell the owner. */
function ledgerMoved(l: Ledger): boolean {
  return l.sales.closedCount > 0 || Number(l.money.kirim.jami) !== 0 || Number(l.money.chiqim.jami) !== 0;
}

/**
 * A close whose report never went, sent after its day ended (K5). When money moved after the count
 * the day figures run past the count, so the report carries the after-count block of the update,
 * under a header for a first report; otherwise it is the plain close report. Call inside `serial`.
 */
async function sendUnsentCloseReport(c: DayCloseRow): Promise<DeliveryResult> {
  const dayEnd = tradingDayRange(c.day).end;
  // A morning count of a forgotten night (K1) was made after its day ended: nothing came after it.
  if (c.closedAt.getTime() >= dayEnd.getTime()) return sendCloseReportNow(c, false);
  const after = await reportsService.ledgerForRange(c.closedAt, dayEnd, c.day);
  if (!ledgerMoved(after)) return sendCloseReportNow(c, false);
  return sendCloseReportNow(c, false, await lateReportText(c, after, [LATE_SENT_HEADER]));
}

const RETRY_AFTER_FAILURE_MS = 10 * 60 * 1000;
const retryNotBefore = new Map<string, number>();
/** Days of a late/unclosed report that Telegram accepted after its send had timed out: their duty is done. */
const acceptedLate = new Set<string>();
let dayReportsInFlight = false;
/** Days whose "bot is off" row is written: one per trading day, however many minutes it lasts. */
const botOffNoted = new Set<string>();

/**
 * The bot is off (it could not start, K3) and a due report could not go: one REPORT_SEND_FAILED
 * `bot_off` row for that trading day, so Amallar tarixi shows it. Never throws.
 */
async function noteBotOff(day: string): Promise<void> {
  if (botOffNoted.has(day)) return;
  botOffNoted.add(day);
  await logDelivery(day, 'day', 'BOT_OFF', true);
}
const monthlyRetryNotBefore = new Map<string, number>();

/**
 * One ended trading day's report duty (D21), inside `serial`:
 * a close not yet reported sends its report; a close already reported sends an
 * update only when money moved after the count; a day never closed sends the
 * day report marked "kun yopilmadi" when anything happened in it.
 */
async function dayDuty(day: string): Promise<DeliveryResult | 'NONE'> {
  if (acceptedLate.delete(day)) return 'SENT';
  const c = await dayCloseRepo.findByDay(day);
  if (c && !c.reportSentAt) return sendUnsentCloseReport(c);
  let kind: ReportKind;
  let text: string;
  if (c) {
    const after = await reportsService.ledgerForRange(c.closedAt, tradingDayRange(day).end, day);
    if (!ledgerMoved(after)) return 'NONE';
    kind = 'late';
    text = await lateReportText(c, after);
  } else {
    if (!ledgerMoved(await reportsService.dailyLedger(day))) return 'NONE';
    kind = 'unclosed';
    text = [UNCLOSED_HEADER, '', await dayReportText(day)].join('\n');
  }
  const result = await sendWithin(text, async () => {
    acceptedLate.add(day);
    await logDelivery(day, kind, 'SENT', false);
  });
  await logDelivery(day, kind, result, false);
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

  /**
   * D21: every ended trading day owes the owner one report. Runs at start-up
   * (a till that was off catches up, at most 7 days) and every minute. A day's
   * duty is done when its report was accepted, or when it needs none; only then
   * does the marker move, so nothing is skipped by a failure.
   */
  runOwnerDayReports(now = new Date()): Promise<void> {
    // One queued-or-running run is enough: the scheduler asks every minute and must not pile up behind a slow send.
    if (dayReportsInFlight) return Promise.resolve();
    dayReportsInFlight = true;
    return serial(async () => {
      try {
        await this.runOwnerDayReportsNow(now);
      } finally {
        dayReportsInFlight = false;
      }
    });
  },

  async runOwnerDayReportsNow(now: Date): Promise<void> {
    if (!this.ownerDayReportEnabled()) return;
    const lastDone = settingsService.get('daily_report_last_sent_date') || null;
    // A morning count of a forgotten night (K1) closes a day whose duty may already be done (its
    // "Kun yopilmadi" went at 05:00). Its close report is still owed: send it, and retry it like any
    // other, without moving the marker or sending the day's "Kun yopilmadi" again.
    if (lastDone) {
      const oldest = shiftTradingDay(tradingDayOf(now), -7);
      for (const c of await dayCloseRepo.unreported(oldest, lastDone)) {
        const key = `close:${c.id}`;
        if ((retryNotBefore.get(key) ?? 0) > now.getTime()) return;
        const result = await sendUnsentCloseReport(c);
        if (result === 'BOT_OFF') {
          await noteBotOff(c.day);
          return;
        }
        if (result === 'FAILED') {
          retryNotBefore.set(key, now.getTime() + RETRY_AFTER_FAILURE_MS);
          return;
        }
        retryNotBefore.delete(key);
      }
    }
    const due = reportDaysDue(lastDone, tradingDayOf(now));
    for (const day of due) {
      if ((retryNotBefore.get(day) ?? 0) > now.getTime()) return;
      const result = await dayDuty(day);
      if (result === 'BOT_OFF') {
        // The bot is still starting (or retrying, K3): try next minute, and say so once for the day.
        await noteBotOff(day);
        return;
      }
      if (result === 'FAILED') {
        retryNotBefore.set(day, now.getTime() + RETRY_AFTER_FAILURE_MS);
        return;
      }
      retryNotBefore.delete(day);
      await settingRepo.upsert('daily_report_last_sent_date', day);
      await settingsService.loadAll();
    }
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

  /**
   * Sends last month's P&L. Answers what Telegram answered (null when there was nobody to send to).
   * The month is marked sent only on SENT, and before its audit row; the audit write never throws.
   */
  async sendMonthlyTelegramSummary(now = new Date()): Promise<DeliveryResult | null> {
    const ownerUserId = await getOwnerUserId();
    if (!ownerUserId) return null;
    const audit = async (action: 'REPORT_SENT' | 'REPORT_SEND_FAILED', entityType: string, metadata: Record<string, unknown>) => {
      try {
        await auditService.log({ userId: ownerUserId, action, entityType, metadata });
      } catch (error) {
        console.error('[report] audit row not written:', error);
      }
    };

    const chatId = settingsService.get('owner_telegram_chat_id') || '';
    const botToken = settingsService.get('telegram_bot_token') || '';
    if (!chatId || !botToken) {
      const { key } = previousMonthBounds(now);
      await audit('REPORT_SEND_FAILED', 'Setting', { period: key, kind: 'monthly', reason: 'missing_telegram_config' });
      return 'FAILED';
    }

    const { start, key } = previousMonthBounds(now);
    const report = await reportsService.monthly(start);
    const message = telegramBotService.formatMonthlyMessage(report);
    const sent = { period: key, kind: 'monthly', channel: 'telegram' };

    // Marked sent only when Telegram accepted it. A send that answers after the 30 s limit is marked then.
    const result = await sendWithin(message, async () => {
      await settingRepo.upsert('monthly_report_last_sent_month', key);
      await settingsService.loadAll();
      await audit('REPORT_SENT', 'Report', sent);
    });
    if (result === 'SENT') {
      await settingRepo.upsert('monthly_report_last_sent_month', key);
      await audit('REPORT_SENT', 'Report', sent);
    } else if (result === 'FAILED') {
      // BOT_OFF is not logged: the scheduler would write it on every attempt while the bot starts.
      await audit('REPORT_SEND_FAILED', 'Report', { period: key, kind: 'monthly', reason: 'telegram_failed' });
    }
    return result;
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
    if ((monthlyRetryNotBefore.get(key) ?? 0) > now.getTime()) return;
    const result = await this.sendMonthlyTelegramSummary(now);
    // A refusal or a bot that is off waits like a day report does: at most one attempt every 10 minutes.
    if (result === 'FAILED' || result === 'BOT_OFF') monthlyRetryNotBefore.set(key, now.getTime() + RETRY_AFTER_FAILURE_MS);
    else monthlyRetryNotBefore.delete(key);
    await settingsService.loadAll();
  },
};
