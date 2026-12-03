import { settingsService } from './settings.service';
import { reportsService } from './reports.service';
import { debtService } from './debt.service';
import { expenseService } from './expense.service';
import { stockService } from './stock.service';
import { formatDayKeyUZ, formatUZS } from '../lib/format';
import { chunkTelegramLines } from '../lib/telegram-chunks';
import { escapeHtml as esc } from '../lib/escape-html';
import { buildSummaryWorkbook } from './summary-workbook';
import {
  tradingDayAnchor,
  tradingDayOf,
  tradingDayRange,
  tradingDayStart,
  tradingMonthOf,
  tradingMonthRange,
} from '../lib/time';

// Explicit ASCII-space grouping: `uz-UZ` groups with commas or NBSP depending on the ICU data (money rules §4, 33).
const formatMoney = formatUZS;

/** "Kirim: <b>jami</b> so'm (naqd n · karta k)" for a ledger Naqd/Karta split. */
function splitLine(label: string, split: { naqd: string; karta: string; jami: string }): string {
  return `  ${label}: <b>${formatMoney(split.jami)}</b> so'm (naqd ${formatMoney(split.naqd)} · karta ${formatMoney(split.karta)})`;
}

/** "DD.MM.YYYY" of the trading day containing `date`. */
function formatDateLabel(date: Date) {
  return formatDayKeyUZ(tradingDayOf(date));
}

const UZBEK_MONTHS = [
  'Yanvar', 'Fevral', 'Mart', 'Aprel', 'May', 'Iyun',
  'Iyul', 'Avgust', 'Sentabr', 'Oktabr', 'Noyabr', 'Dekabr',
];

function formatMonthLabel(yearMonth: string) {
  const [y, m] = yearMonth.split('-');
  const idx = Number(m) - 1;
  return `${UZBEK_MONTHS[idx] ?? m} ${y}`;
}

function parseMonthArg(text: string): { year: number; month: number } | null {
  const m = text.match(/(\d{4})-(\d{1,2})/);
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  if (!Number.isFinite(year) || !Number.isFinite(month) || month < 1 || month > 12) return null;
  return { year, month };
}

/** Whether Telegram took a message: a return value, never an exception. */
export type DeliveryResult = 'SENT' | 'BOT_OFF' | 'FAILED';

let botInstance: any = null;
let restartTimeout: NodeJS.Timeout | null = null;

/**
 * Start-up against a network that is not there yet (K3). Every stop (and so every settings restart)
 * starts a new generation: a start begun in an older one never launches its bot, so two bots never run
 * at once. A failed start is retried on `startRetryDelayMs` until it succeeds, the token is removed, or
 * a newer start takes over.
 */
let generation = 0;
let inFlight: { gen: number; promise: Promise<boolean> } | null = null;
let retryTimer: NodeJS.Timeout | null = null;
let retryAttempt = 0;
let telegrafModule: typeof import('telegraf') | null = null;

const START_RETRY_STEPS_MS = [30_000, 60_000, 120_000];
const START_RETRY_EVERY_MS = 5 * 60_000;

/** The wait before start attempt `attempt + 1` after a failure: 30 s, 1 min, 2 min, then every 5 min. */
export function startRetryDelayMs(attempt: number): number {
  return START_RETRY_STEPS_MS[attempt] ?? START_RETRY_EVERY_MS;
}

function clearStartRetry(): void {
  if (retryTimer) clearTimeout(retryTimer);
  retryTimer = null;
}

function botConfigured(): boolean {
  return !!settingsService.get('telegram_bot_token') && !!settingsService.get('owner_telegram_chat_id');
}

export const telegramBotService = {
  /** One start attempt. True when a bot is running afterwards. */
  start(): Promise<boolean> {
    if (botInstance) return Promise.resolve(true);
    if (inFlight && inFlight.gen === generation) return inFlight.promise;
    const gen = generation;
    const promise = this.startOnce(gen).finally(() => {
      if (inFlight?.promise === promise) inFlight = null;
    });
    inFlight = { gen, promise };
    return promise;
  },

  /**
   * Starts the bot, and keeps trying on the backoff while it cannot (the till booted before its
   * network). Stops when it started, when the token or chat is removed, or when a stop or a settings
   * restart superseded it.
   */
  async startWithRetry(): Promise<void> {
    clearStartRetry();
    const gen = generation;
    const started = await this.start();
    if (started || gen !== generation || !botConfigured()) {
      retryAttempt = 0;
      return;
    }
    const delay = startRetryDelayMs(retryAttempt);
    retryAttempt += 1;
    console.log(`[TelegramBot] ${Math.round(delay / 1000)} s dan keyin qayta urinadi`);
    retryTimer = setTimeout(() => {
      retryTimer = null;
      if (gen === generation) void this.startWithRetry();
    }, delay);
  },

  async startOnce(gen: number): Promise<boolean> {
    const token = settingsService.get('telegram_bot_token');
    const ownerChatId = settingsService.get('owner_telegram_chat_id');

    if (!token || !ownerChatId) {
      console.log('[TelegramBot] Token yoki Chat ID topilmadi, bot ishga tushmadi');
      return false;
    }

    try {
      telegrafModule ??= await import('telegraf');
      const { Telegraf, Markup } = telegrafModule;
      const bot = new Telegraf(token);
      // Telegraf rethrows a failed handler out of its polling loop when no
      // handler is set, which ends polling. Only the message is logged: the
      // error object of a failed request carries the token in its URL.
      bot.catch((err: unknown) => {
        console.error('[TelegramBot] Buyruqni bajarishda xatolik:', err instanceof Error ? err.message : String(err));
      });

      const botInfo = await bot.telegram.getMe();
      console.log(`[TelegramBot] Bot @${botInfo.username} sifatida ulandi`);

      // Security: only respond to the configured owner chat.
      bot.use(async (ctx, next) => {
        if (ctx.chat?.id.toString() !== ownerChatId) {
          console.warn(`[TelegramBot] Ruxsatsiz foydalanish: ${ctx.chat?.id}`);
          if (ctx.updateType === 'message') {
            await ctx.reply('⛔️ Sizda ushbu botdan foydalanish huquqi yo\'q.');
          }
          return;
        }
        return next();
      });

      const mainMenu = Markup.inlineKeyboard([
        [
          Markup.button.callback('📊 Bugun', 'report_today'),
          Markup.button.callback('📅 Kecha', 'report_yesterday'),
        ],
        [
          Markup.button.callback('📄 Bugungi PDF', 'pdf_today'),
          Markup.button.callback('📄 Kechagi PDF', 'pdf_yesterday'),
        ],
        [
          Markup.button.callback('📋 Hafta yakuni', 'report_week'),
          Markup.button.callback('📈 Oylik hisobot', 'report_month'),
        ],
        [
          Markup.button.callback('💳 Qarzlar', 'debts_now'),
          Markup.button.callback('📤 Xarajatlar', 'expenses_today'),
        ],
        [
          Markup.button.callback('📦 Omborxona', 'stock_low'),
          Markup.button.callback('👥 Ofitsiantlar', 'waiters_today'),
        ],
        [
          Markup.button.callback('❓ Yordam', 'help_action'),
        ],
      ]);

      const sendDailyReport = async (ctx: any, date: Date) => {
        try {
          try { if (ctx.callbackQuery) await ctx.answerCbQuery(); } catch {}
          const report = await reportsService.daily(date);
          const message = this.formatReportMessage(date, report);
          await ctx.replyWithHTML(message, mainMenu);
        } catch (error) {
          console.error('[TelegramBot] Hisobot yaratishda xatolik:', error);
          await ctx.reply('❌ Hisobotni yaratishda xatolik yuz berdi.');
        }
      };

      const sendDailyPdf = async (ctx: any, date: Date) => {
        let tmpPath: string | null = null;
        try {
          try { if (ctx.callbackQuery) await ctx.answerCbQuery(); } catch {}
          await ctx.reply('📄 PDF tayyorlanmoqda, biroz kuting…');

          const { generateDailyReportPdf } = await import('../../pdf-report');
          const os = await import('os');
          const path = await import('path');
          const fs = await import('fs/promises');

          // Filename should match the Tashkent calendar day of the report,
          // not the server-local one — owner files often archive by day key.
          const dayKey = tradingDayOf(date);
          const filename = `chayxana-moliyaviy-${dayKey}.pdf`;
          tmpPath = path.join(os.tmpdir(), `chayxana-bot-${Date.now()}-${filename}`);

          await generateDailyReportPdf({ date, outputPath: tmpPath });

          // Telegram doc upload requires a buffer or path; pass the file path.
          await ctx.replyWithDocument(
            { source: tmpPath, filename },
            {
              caption: `📊 ${formatDateLabel(date)} — kunlik moliyaviy PDF hisobot`,
              ...mainMenu,
            },
          );

          // Best-effort cleanup (don't await inside the success path's main await
          // chain — but we already sent the doc, so do it now).
          try { await fs.unlink(tmpPath); } catch {}
          tmpPath = null;
        } catch (error: any) {
          console.error('[TelegramBot] PDF yuborishda xatolik:', error);
          const msg = error?.message ?? String(error);
          await ctx.reply(`❌ PDF yaratishda xatolik: ${msg}`).catch(() => {});
          if (tmpPath) {
            try {
              const fs = await import('fs/promises');
              await fs.unlink(tmpPath);
            } catch {}
          }
        }
      };

      const sendMonthlyReport = async (ctx: any, year: number, month: number) => {
        try {
          try { if (ctx.callbackQuery) await ctx.answerCbQuery(); } catch {}
          // Tashkent-anchored month start regardless of server TZ.
          const monthKey = `${year}-${String(month).padStart(2, '0')}`;
          const monthStart = tradingMonthRange(monthKey).start;
          const report = await reportsService.monthly(monthStart);
          const message = this.formatMonthlyMessage(report);
          await ctx.replyWithHTML(message, mainMenu);
        } catch (error) {
          console.error('[TelegramBot] Oylik hisobot yaratishda xatolik:', error);
          await ctx.reply('❌ Oylik hisobotni olishda xatolik yuz berdi.');
        }
      };

      const sendWeekSummary = async (ctx: any) => {
        try {
          try { if (ctx.callbackQuery) await ctx.answerCbQuery(); } catch {}
          await ctx.reply('📋 So\'nggi 7 kun yig\'ilmoqda, biroz kuting…');
          // Walk the last 7 Tashkent calendar days backwards. Pre-fix this used
          // server-local setHours+setDate which shifted by 5h on UTC hosts.
          const days: Array<{ date: Date; report: any | null }> = [];
          for (let offset = 6; offset >= 0; offset--) {
            const d = tradingDayAnchor(offset);
            try {
              const report = await reportsService.daily(d);
              days.push({ date: d, report });
            } catch (e) {
              // Kept as a row that says so: a day missing silently would leave the week short.
              console.error('[TelegramBot] Kun hisoboti olishda xato:', d, e);
              days.push({ date: d, report: null });
            }
          }
          // The week's totals are read once from the ledger of the whole range, never summed here.
          const first = tradingDayOf(days[0]!.date);
          const last = tradingDayOf(days[days.length - 1]!.date);
          const week = await reportsService.ledgerForRange(tradingDayRange(first).start, tradingDayRange(last).end, `${first}..${last}`);
          const summary = this.formatWeekSummary(days, week);
          await ctx.replyWithHTML(summary, mainMenu);
        } catch (error) {
          console.error('[TelegramBot] Hafta yakuni yaratishda xatolik:', error);
          await ctx.reply('❌ Hafta yakunini olishda xatolik yuz berdi.');
        }
      };

      const sendDebtsSnapshot = async (ctx: any) => {
        try {
          try { if (ctx.callbackQuery) await ctx.answerCbQuery(); } catch {}
          const { items: debts } = await debtService.list({});
          const open = debts.filter((d: any) => d.status === 'OPEN' || d.status === 'PARTIAL');
          const message = this.formatDebtsMessage(open);
          await ctx.replyWithHTML(message, mainMenu);
        } catch (error) {
          console.error('[TelegramBot] Qarzlar ro\'yxatida xatolik:', error);
          await ctx.reply('❌ Qarzlar ro\'yxatini olishda xatolik yuz berdi.');
        }
      };

      const sendExpensesToday = async (ctx: any) => {
        try {
          try { if (ctx.callbackQuery) await ctx.answerCbQuery(); } catch {}
          const message = await this.buildExpensesMessage(tradingDayOf());
          await ctx.replyWithHTML(message, mainMenu);
        } catch (error) {
          console.error('[TelegramBot] Xarajatlar olishda xatolik:', error);
          await ctx.reply('❌ Xarajatlarni olishda xatolik yuz berdi.');
        }
      };

      const sendLowStock = async (ctx: any) => {
        try {
          try { if (ctx.callbackQuery) await ctx.answerCbQuery(); } catch {}
          const items = await stockService.listCounted();
          const messages = this.formatStockMessage(items);
          for (let i = 0; i < messages.length; i += 1) {
            const last = i === messages.length - 1;
            await ctx.replyWithHTML(messages[i], last ? mainMenu : undefined);
          }
        } catch (error) {
          console.error('[TelegramBot] Omborxona ma\'lumotida xatolik:', error);
          await ctx.reply('❌ Omborxona ma\'lumotini olishda xatolik yuz berdi.');
        }
      };

      const sendWaitersToday = async (ctx: any, date: Date) => {
        try {
          try { if (ctx.callbackQuery) await ctx.answerCbQuery(); } catch {}
          const report = await reportsService.daily(date);
          const message = this.formatWaitersMessage(date, report.perWaiter ?? [], report.perWaiterTotals);
          await ctx.replyWithHTML(message, mainMenu);
        } catch (error) {
          console.error('[TelegramBot] Ofitsiantlar hisobotida xatolik:', error);
          await ctx.reply('❌ Ofitsiantlar hisobotini olishda xatolik yuz berdi.');
        }
      };

      const sendDateHelp = async (ctx: any) => {
        try { if (ctx.callbackQuery) await ctx.answerCbQuery(); } catch {}
        await ctx.reply(
          '🗓 <b>Sana bo\'yicha hisobot olish</b>\n\n' +
          '<code>/sana 2026-05-12</code> — kunlik hisobot\n' +
          '<code>/oy 2026-05</code> — oylik hisobot\n' +
          '<code>/oldin 5</code> — 5 kun oldingi hisobot\n\n' +
          'Sana <b>YIL-OY-KUN</b>, oy esa <b>YIL-OY</b> formatida.',
          { parse_mode: 'HTML', ...mainMenu },
        );
      };

      const sendHelp = async (ctx: any) => {
        try { if (ctx.callbackQuery) await ctx.answerCbQuery(); } catch {}
        await ctx.reply(
          'Chayxana boshqaruv boti — restoran moliyaviy holatini kuzatish.\n\n' +
          '<i>Savdo kuni 05:00 da tugaydi: 00:00–05:00 dagi savdo oldingi kunga yoziladi.</i>\n\n' +
          '<b>Asosiy hisobotlar:</b>\n' +
          '/bugun — Bugungi to\'liq hisobot\n' +
          '/kecha — Kechagi hisobot\n' +
          '/hafta — So\'nggi 7 kun yakuni\n' +
          '/oylik — Joriy oy yakuni\n' +
          '/oy <i>YIL-OY</i> — Tanlangan oy (masalan <code>/oy 2026-05</code>)\n' +
          '/sana <i>YIL-OY-KUN</i> — Tanlangan kun (masalan <code>/sana 2026-05-12</code>)\n' +
          '/oldin <i>N</i> — N kun oldingi hisobot\n\n' +
          '<b>Tezkor ma\'lumotlar:</b>\n' +
          '/qarzlar — Hozirgi ochiq qarzlar ro\'yxati\n' +
          '/xarajatlar — Bugungi xarajatlar va turkumlari\n' +
          '/omborxona — Mahsulotlar qoldig\'i (eng kam yetadiganlari)\n' +
          '/ofitsiantlar — Ofitsiantlar bo\'yicha bugungi ko\'rsatkich\n\n' +
          '<b>PDF hisobot:</b>\n' +
          '/pdf — Bugungi kun PDF hisoboti\n' +
          '/pdf <i>YIL-OY-KUN</i> — Tanlangan kun PDF\'i (masalan <code>/pdf 2026-05-12</code>)\n\n' +
          '<b>Umumiy hisobot (sana oralig\'i):</b>\n' +
          '/umumiy — Joriy oy (1-kundan bugungacha)\n' +
          '/umumiy <i>2026-05-01 2026-05-23</i> — Sana oralig\'i\n' +
          '/excel — Xuddi shu hisobot Excel formatida\n' +
          '/excel <i>2026-05-01 2026-05-23</i> — Sana oralig\'i Excel\n\n' +
          '/yordam — Shu yordam matni',
          { parse_mode: 'HTML', ...mainMenu },
        );
      };

      const parseDateArg = (text: string): Date | null => {
        const m = text.match(/(\d{4})-(\d{2})-(\d{2})/);
        if (!m) return null;
        const [, y, mo, d] = m;
        let date: Date;
        try {
          date = tradingDayStart(`${y}-${mo}-${d}`);
        } catch {
          return null;
        }
        // Reject "today + 1" in Tashkent frame.
        const tomorrow = tradingDayAnchor(-1);
        if (date >= tomorrow) return null;
        return date;
      };

      // Parse two dates out of a command like "/umumiy 2026-05-01 2026-05-23".
      // Missing args → defaults to first-of-current-month → today (matches the
      // ReportsPage "Umumiy" tab default range). All anchored in Tashkent.
      const parseRangeArgs = (text: string): { from: Date; to: Date } => {
        const matches = [...text.matchAll(/(\d{4})-(\d{2})-(\d{2})/g)];
        const todayStart = tradingDayAnchor();
        const monthStart = tradingMonthRange(tradingMonthOf()).start;

        const parseAt = (idx: number) => {
          const m = matches[idx];
          if (!m) return null;
          try {
            return tradingDayStart(`${m[1]}-${m[2]}-${m[3]}`);
          } catch {
            return null;
          }
        };

        const from = parseAt(0) ?? monthStart;
        const to = parseAt(1) ?? todayStart;
        // Ensure ordering — if user typo's reversed dates, swap.
        return from <= to ? { from, to } : { from: to, to: from };
      };

      // Compact HTML summary of the Umumiy report.
      const sendSummaryText = async (ctx: any, from: Date, to: Date) => {
        try {
          try { if (ctx.callbackQuery) await ctx.answerCbQuery(); } catch {}
          const report = await reportsService.summary({ from, to });
          await ctx.replyWithHTML(this.formatSummaryMessage(report), mainMenu);
        } catch (error) {
          console.error('[TelegramBot] Umumiy hisobot xatosi:', error);
          await ctx.reply('❌ Umumiy hisobotni olishda xatolik yuz berdi.');
        }
      };

      // Generate XLSX with 4 sheets (Sotuv, Xarajat, Kirim va chiqim, Yakun)
      // and send as a Telegram document. Mirrors sendDailyPdf's tmp-file pattern.
      const sendSummaryExcel = async (ctx: any, from: Date, to: Date) => {
        let tmpPath: string | null = null;
        try {
          try { if (ctx.callbackQuery) await ctx.answerCbQuery(); } catch {}
          await ctx.reply('📊 Excel tayyorlanmoqda, biroz kuting…');

          const report = await reportsService.summary({ from, to });
          const os = await import('os');
          const path = await import('path');
          const fs = await import('fs/promises');

          const wb = await buildSummaryWorkbook(report);

          const filename = `chayxana-umumiy-${report.from}-${report.to}.xlsx`;
          tmpPath = path.join(os.tmpdir(), `chayxana-bot-${Date.now()}-${filename}`);
          await wb.xlsx.writeFile(tmpPath);

          await ctx.replyWithDocument(
            { source: tmpPath, filename },
            {
              caption: `📊 Umumiy moliyaviy hisobot\n${formatDateLabel(from)} → ${formatDateLabel(to)}`,
              ...mainMenu,
            },
          );

          try { await fs.unlink(tmpPath); } catch {}
          tmpPath = null;
        } catch (error: any) {
          console.error('[TelegramBot] Excel yuborishda xatolik:', error);
          const msg = error?.message ?? String(error);
          await ctx.reply(`❌ Excel yaratishda xatolik: ${msg}`).catch(() => {});
          if (tmpPath) {
            try {
              const fs = await import('fs/promises');
              await fs.unlink(tmpPath);
            } catch {}
          }
        }
      };

      // ─── Commands ───
      bot.start((ctx) => ctx.reply('✅ Chayxana hisobot boti ishga tushdi.', mainMenu));
      bot.help(sendHelp);
      bot.command(['yordam', 'help'], sendHelp);

      bot.command(['bugun', 'today'], (ctx) => sendDailyReport(ctx, tradingDayAnchor()));
      bot.command(['kecha', 'yesterday'], (ctx) => {
        sendDailyReport(ctx, tradingDayAnchor(1));
      });
      bot.command(['hafta', 'week'], sendWeekSummary);

      bot.command(['oylik', 'month'], (ctx) => {
        // Current Tashkent month.
        const [yyyy, mm] = tradingMonthOf().split('-');
        sendMonthlyReport(ctx, parseInt(yyyy!, 10), parseInt(mm!, 10));
      });
      bot.command(['oy'], async (ctx) => {
        const text = (ctx.message as any)?.text ?? '';
        const parsed = parseMonthArg(text);
        if (!parsed) {
          await ctx.reply(
            '❗ Oyni to\'g\'ri formatda yozing: <code>/oy 2026-05</code>',
            { parse_mode: 'HTML' },
          );
          return;
        }
        await sendMonthlyReport(ctx, parsed.year, parsed.month);
      });

      bot.command(['sana', 'date'], async (ctx) => {
        const text = (ctx.message as any)?.text ?? '';
        const date = parseDateArg(text);
        if (!date) {
          await ctx.reply(
            '❗ Sanani to\'g\'ri formatda yozing: <code>/sana 2026-05-12</code>',
            { parse_mode: 'HTML' },
          );
          return;
        }
        await sendDailyReport(ctx, date);
      });

      bot.command(['oldin', 'ago'], async (ctx) => {
        const text = (ctx.message as any)?.text ?? '';
        const m = text.match(/(\d+)/);
        const n = m ? parseInt(m[1], 10) : NaN;
        if (!Number.isFinite(n) || n < 0 || n > 365) {
          await ctx.reply(
            '❗ Necha kun oldin? <code>/oldin 7</code> kabi yozing (0–365).',
            { parse_mode: 'HTML' },
          );
          return;
        }
        await sendDailyReport(ctx, tradingDayAnchor(n));
      });

      bot.command(['qarzlar', 'debts'], sendDebtsSnapshot);
      bot.command(['xarajatlar', 'expenses'], sendExpensesToday);
      bot.command(['omborxona', 'stock'], sendLowStock);
      bot.command(['ofitsiantlar', 'waiters'], (ctx) => sendWaitersToday(ctx, tradingDayAnchor()));

      // /pdf — today's daily report as a PDF
      // /pdf 2026-05-12 — specific date
      bot.command(['pdf'], async (ctx) => {
        const text = (ctx.message as any)?.text ?? '';
        const date = parseDateArg(text) ?? tradingDayAnchor();
        await sendDailyPdf(ctx, date);
      });

      // /umumiy [from] [to] — cross-category P&L + Cash basis summary
      // /umumiy 2026-05-01 2026-05-23  (defaults: this month → today)
      bot.command(['umumiy', 'summary'], async (ctx) => {
        const text = (ctx.message as any)?.text ?? '';
        const { from, to } = parseRangeArgs(text);
        await sendSummaryText(ctx, from, to);
      });

      // /excel [from] [to] — same summary as XLSX workbook
      bot.command(['excel'], async (ctx) => {
        const text = (ctx.message as any)?.text ?? '';
        const { from, to } = parseRangeArgs(text);
        await sendSummaryExcel(ctx, from, to);
      });

      // ─── Action buttons ───
      bot.action('report_today', (ctx) => sendDailyReport(ctx, tradingDayAnchor()));
      bot.action('report_yesterday', (ctx) => sendDailyReport(ctx, tradingDayAnchor(1)));
      bot.action('report_week', sendWeekSummary);
      bot.action('report_month', (ctx) => {
        const [yyyy, mm] = tradingMonthOf().split('-');
        sendMonthlyReport(ctx, parseInt(yyyy!, 10), parseInt(mm!, 10));
      });
      bot.action('debts_now', sendDebtsSnapshot);
      bot.action('expenses_today', sendExpensesToday);
      bot.action('stock_low', sendLowStock);
      bot.action('waiters_today', (ctx) => sendWaitersToday(ctx, tradingDayAnchor()));
      bot.action('pdf_today', (ctx) => sendDailyPdf(ctx, tradingDayAnchor()));
      bot.action('pdf_yesterday', (ctx) => sendDailyPdf(ctx, tradingDayAnchor(1)));
      bot.action('date_help', sendDateHelp);
      bot.action('help_action', sendHelp);

      try {
        await bot.telegram.setMyCommands([
          { command: 'bugun', description: 'Bugungi moliyaviy hisobot' },
          { command: 'kecha', description: 'Kechagi moliyaviy hisobot' },
          { command: 'hafta', description: 'So\'nggi 7 kun yakuni' },
          { command: 'oylik', description: 'Joriy oy yakuni' },
          { command: 'oy', description: 'Tanlangan oy yakuni (YIL-OY)' },
          { command: 'sana', description: 'Tanlangan kun hisoboti (YIL-OY-KUN)' },
          { command: 'oldin', description: 'N kun oldingi hisobot' },
          { command: 'qarzlar', description: 'Ochiq qarzlar ro\'yxati' },
          { command: 'xarajatlar', description: 'Bugungi xarajatlar' },
          { command: 'omborxona', description: 'Eng kam yetadigan mahsulotlar' },
          { command: 'ofitsiantlar', description: 'Bugungi ofitsiantlar ko\'rsatkichi' },
          { command: 'pdf', description: 'Kunlik PDF hisobot (yoki /pdf YIL-OY-KUN)' },
          { command: 'umumiy', description: 'Umumiy hisobot (yoki /umumiy FROM TO)' },
          { command: 'excel', description: 'Umumiy hisobot Excel formatida' },
          { command: 'yordam', description: 'Buyruqlar ro\'yxati' },
          { command: 'start', description: 'Botni qayta ishga tushirish' },
        ]);
      } catch (err) {
        console.error('[TelegramBot] Buyruqlar menyusini o\'rnatishda xatolik:', err);
      }

      // A stop or a restart since this attempt began: its bot is never launched.
      if (gen !== generation) return false;
      if (botInstance) return true;
      // launch() settles only when polling ends. A rejection means it ended on
      // its own (the network stayed away past Telegraf's retries, or another
      // copy of the bot took the token): it used to be an unhandled rejection
      // and a bot that stayed dead until the app restarted. Start again on the
      // usual backoff, unless a stop or a restart has taken over meanwhile.
      bot.launch().catch((err: unknown) => {
        console.error("[TelegramBot] Bot to'xtab qoldi:", err instanceof Error ? err.message : String(err));
        if (botInstance !== bot || gen !== generation) return;
        botInstance = null;
        void telegramBotService.startWithRetry();
      });
      botInstance = bot;
      console.log('[TelegramBot] Bot muvaffaqiyatli ishga tushdi');

      process.once('SIGINT', () => bot.stop('SIGINT'));
      process.once('SIGTERM', () => bot.stop('SIGTERM'));
      return true;
    } catch (error: any) {
      console.error('[TelegramBot] Ishga tushirishda xatolik:', error.message);
      return false;
    }
  },

  async stop() {
    generation += 1;
    clearStartRetry();
    retryAttempt = 0;
    if (botInstance) {
      try {
        await botInstance.stop('RESTART');
      } catch (e) {}
      botInstance = null;
    }
  },

  restart() {
    if (restartTimeout) clearTimeout(restartTimeout);
    restartTimeout = setTimeout(async () => {
      console.log('[TelegramBot] Qayta ishga tushirilmoqda...');
      await this.stop();
      await this.startWithRetry();
    }, 1500);
  },

  async sendMessage(text: string): Promise<DeliveryResult> {
    if (!botInstance) {
      console.warn('[TelegramBot] Xabar yuborib bo\'lmadi: Bot yoqilmagan');
      return 'BOT_OFF';
    }
    const chatId = settingsService.get('owner_telegram_chat_id');
    if (!chatId) return 'BOT_OFF';
    try {
      await botInstance.telegram.sendMessage(chatId, text, { parse_mode: 'HTML' });
      return 'SENT';
    } catch (error) {
      console.error('[TelegramBot] Xabar yuborishda xatolik:', error);
      return 'FAILED';
    }
  },

  /**
   * Daily P&L message.
   *
   * Every figure is read from `report.ledger` (`ledger.money` for Sotuv, Kirim, Chiqim,
   * Tan narx, Xarajat, Foyda and Kassa); this formatter adds nothing up itself. Callers pass a
   * current `reportsService.daily()` payload.
   */
  formatReportMessage(date: Date, report: any): string {
    const L = report.ledger;
    const money = L.money;
    const lines: string[] = [];
    lines.push(`📊 <b>${formatDateLabel(date)} — kunlik hisobot</b>`);
    lines.push('');

    lines.push('━━━━━━━━━━━━━━━━━━━━');
    lines.push(`🍽 <b>Sotuv</b>`);
    lines.push(`  Yopilgan buyurtmalar: <b>${L.sales.closedCount}</b> ta`);
    lines.push(`  Ovqat jami: <b>${formatMoney(L.sales.gross)}</b> so'm`);
    if (Number(L.sales.discount) > 0) {
      lines.push(`  Chegirma: <b>-${formatMoney(L.sales.discount)}</b> so'm`);
    }
    lines.push(`  Sotuv: <b>${formatMoney(money.sotuv)}</b> so'm`);
    lines.push(`  ✨ Xizmat haqi: <b>${formatMoney(money.xizmatHaqi)}</b> so'm`);
    if (Number(L.sales.debtSales) > 0) {
      lines.push(`  Nasiyaga sotildi: <b>${formatMoney(L.sales.debtSales)}</b> so'm`);
    }
    if (L.sales.canceledCount > 0) {
      lines.push(`  Bekor qilinganlar: <b>${L.sales.canceledCount}</b> ta`);
    }
    lines.push('');

    lines.push('━━━━━━━━━━━━━━━━━━━━');
    lines.push(`📥 <b>Kirim</b>`);
    lines.push(`  Naqd to'lov: <b>${formatMoney(L.cashflow.orderCash)}</b> so'm`);
    lines.push(`  Karta to'lov: <b>${formatMoney(L.cashflow.orderCard)}</b> so'm`);
    if (Number(L.cashflow.debtRepaidCash) > 0) {
      lines.push(`  Nasiya to'lovi (naqd): <b>${formatMoney(L.cashflow.debtRepaidCash)}</b> so'm`);
    }
    if (Number(L.cashflow.debtRepaidCard) > 0) {
      lines.push(`  Nasiya to'lovi (karta): <b>${formatMoney(L.cashflow.debtRepaidCard)}</b> so'm`);
    }
    if (Number(L.cashflow.expenseReturns) > 0) {
      lines.push(`  Qaytgan avans: <b>${formatMoney(L.cashflow.expenseReturns)}</b> so'm`);
    }
    lines.push(`  Kirim: <b>${formatMoney(money.kirim.jami)}</b> so'm`);
    lines.push('');

    lines.push('━━━━━━━━━━━━━━━━━━━━');
    lines.push(`📤 <b>Chiqim</b>`);
    lines.push(`  Naqd: <b>${formatMoney(money.chiqim.naqd)}</b> so'm`);
    if (Number(money.chiqim.karta) > 0) {
      lines.push(`  Karta: <b>${formatMoney(money.chiqim.karta)}</b> so'm`);
    }
    lines.push(`  Chiqim: <b>${formatMoney(money.chiqim.jami)}</b> so'm`);
    const byCategory = report.expenses?.byCategory;
    if (Array.isArray(byCategory) && byCategory.length > 0) {
      const top = [...byCategory]
        .filter((c: any) => Number(c.amount) > 0)
        .sort((a: any, b: any) => Number(b.amount) - Number(a.amount))
        .slice(0, 3);
      if (top.length > 0) {
        lines.push(`  Eng katta turkumlar:`);
        top.forEach((c: any) => {
          lines.push(`    • ${esc(c.categoryName)}: ${formatMoney(c.amount)} so'm`);
        });
      }
    }
    // Its own line, not a bullet: the top categories above are not all the parts of Chiqim. A payout is naqd Chiqim, never Xarajat (D16).
    if (Number(L.outflow.waiterPayouts) !== 0) {
      lines.push(`  Ofitsiantlarga berildi: <b>${formatMoney(L.outflow.waiterPayouts)}</b> so'm (Chiqim tarkibida)`);
    }
    if (Number(L.outflow.pendingRepayable) > 0) {
      lines.push(`  ⏳ Qaytishi kutilayotgan avans: <b>${formatMoney(L.outflow.pendingRepayable)}</b> so'm`);
    }
    lines.push('');

    lines.push('━━━━━━━━━━━━━━━━━━━━');
    lines.push(`💰 <b>Natija</b>`);
    lines.push(`  Tan narx: <b>${formatMoney(money.tanNarx)}</b> so'm`);
    lines.push(`  Xarajat: <b>${formatMoney(money.xarajat)}</b> so'm`);
    lines.push(`  ${Number(money.foyda) >= 0 ? '🟢' : '🔴'} Foyda: <b>${formatMoney(money.foyda)}</b> so'm`);
    lines.push(`  💵 Kassa: <b>${formatMoney(money.kassa)}</b> so'm (naqd)`);
    lines.push(`  Qarz qoldig'i: <b>${formatMoney(L.debt.outstandingAsOfEod)}</b> so'm`);

    return lines.join('\n');
  },

  /** /umumiy: the period in the ledger's words (Sotuv, Tan narx, Xarajat, Foyda, Kirim, Chiqim, Kassa). */
  formatSummaryMessage(report: any): string {
    const money = report.money;
    const lines: string[] = [];
    lines.push(`📑 <b>Umumiy hisobot</b>  (${formatDayKeyUZ(report.from)} → ${formatDayKeyUZ(report.to)})`);
    lines.push('');

    lines.push("<b>Sotuv — kategoriyalar bo'yicha</b>");
    if (report.incomes.byMenuCategory.length === 0) {
      lines.push("  <i>Sotuv yo'q</i>");
    } else {
      for (const r of report.incomes.byMenuCategory) {
        lines.push(`  • ${esc(r.categoryName)}: ${formatMoney(r.revenue)} so'm  <i>(${r.qty} ta)</i>`);
      }
    }
    lines.push(`  Ovqat jami: <b>${formatMoney(report.pnl.grossRevenue)}</b> so'm`);
    if (Number(report.pnl.discount) > 0) {
      lines.push(`  Chegirma: <b>-${formatMoney(report.pnl.discount)}</b> so'm`);
    }
    lines.push(`  Sotuv: <b>${formatMoney(money.sotuv)}</b> so'm`);
    lines.push(`  ✨ Xizmat haqi: <b>${formatMoney(money.xizmatHaqi)}</b> so'm`);
    lines.push('');

    lines.push('<b>Foyda</b>');
    lines.push(`  Tan narx: <b>${formatMoney(money.tanNarx)}</b> so'm`);
    lines.push(`  Xarajat: <b>${formatMoney(money.xarajat)}</b> so'm`);
    for (const r of report.pnl.expensesByCategory) {
      lines.push(`    • ${esc(r.categoryName)}: ${formatMoney(r.amount)} so'm`);
    }
    lines.push(`  ${Number(money.foyda) >= 0 ? '🟢' : '🔴'} Foyda: <b>${formatMoney(money.foyda)}</b> so'm`);
    lines.push('');

    lines.push('<b>Kirim va chiqim</b>');
    lines.push(splitLine('Kirim', money.kirim));
    lines.push(splitLine('Chiqim', money.chiqim));
    for (const r of report.chiqimByCategory) {
      lines.push(`    • ${esc(r.categoryName)}: ${formatMoney(r.amount)} so'm`);
    }
    if (Number(report.waiterPayouts) !== 0) {
      lines.push(`    • Ofitsiantlarga berildi: <b>${formatMoney(report.waiterPayouts)}</b> so'm`);
    }
    lines.push(`  💵 Kassa: <b>${formatMoney(money.kassa)}</b> so'm (naqd)`);

    return lines.join('\n');
  },

  /** Oylik hisobot xabari (owner). */
  formatMonthlyMessage(report: any): string {
    const lines: string[] = [];
    const totals = report.totals;
    const money = totals.money;
    lines.push(`📈 <b>${formatMonthLabel(report.month)} — oylik hisobot</b>`);
    lines.push('');

    lines.push('━━━━━━━━━━━━━━━━━━━━');
    lines.push(`🍽 <b>Sotuv</b>`);
    lines.push(`  Yopilgan buyurtmalar: <b>${totals.closedOrders}</b> ta`);
    if (totals.canceledOrders > 0) {
      lines.push(`  Bekor qilinganlar: <b>${totals.canceledOrders}</b> ta`);
    }
    lines.push(`  Ovqat jami: <b>${formatMoney(totals.grossSales)}</b> so'm`);
    if (Number(totals.discounts) > 0) {
      lines.push(`  Chegirma: <b>-${formatMoney(totals.discounts)}</b> so'm`);
    }
    lines.push(`  Sotuv: <b>${formatMoney(money.sotuv)}</b> so'm`);
    lines.push(`  ✨ Xizmat haqi: <b>${formatMoney(money.xizmatHaqi)}</b> so'm`);
    if (Number(totals.debtSales) > 0) {
      lines.push(`  Nasiyaga sotildi: <b>${formatMoney(totals.debtSales)}</b> so'm`);
    }
    lines.push('');

    lines.push('━━━━━━━━━━━━━━━━━━━━');
    lines.push(`📥 <b>Kirim va chiqim</b>`);
    lines.push(splitLine('Kirim', money.kirim));
    lines.push(splitLine('Chiqim', money.chiqim));
    // The month's payload has no category totals, so the payouts are their own line, not a lone bullet of Chiqim.
    if (Number(totals.waiterPayouts) !== 0) {
      lines.push(`  Ofitsiantlarga berildi: <b>${formatMoney(totals.waiterPayouts)}</b> so'm (Chiqim tarkibida)`);
    }
    lines.push('');

    lines.push('━━━━━━━━━━━━━━━━━━━━');
    lines.push(`💰 <b>Natija</b>`);
    lines.push(`  Tan narx: <b>${formatMoney(money.tanNarx)}</b> so'm`);
    lines.push(`  Xarajat: <b>${formatMoney(money.xarajat)}</b> so'm`);
    lines.push(`  ${Number(money.foyda) >= 0 ? '🟢' : '🔴'} Foyda: <b>${formatMoney(money.foyda)}</b> so'm`);
    lines.push(`  💵 Kassa: <b>${formatMoney(money.kassa)}</b> so'm (naqd)`);
    lines.push(`  Oy oxiri qarz qoldig'i: <b>${formatMoney(totals.outstandingDebtEndOfMonth)}</b> so'm`);
    lines.push('');

    // Top 5 days by Sotuv
    const dailySorted = [...(report.daily ?? [])]
      .filter((d: any) => d.sales.closedOrders > 0)
      .sort((a: any, b: any) => Number(b.money.sotuv) - Number(a.money.sotuv))
      .slice(0, 5);
    if (dailySorted.length > 0) {
      lines.push('━━━━━━━━━━━━━━━━━━━━');
      lines.push(`📆 <b>Eng yaxshi kunlar (top ${dailySorted.length})</b>`);
      dailySorted.forEach((d: any) => {
        const dDate = d.date.split('-').slice(-1)[0]; // day part
        lines.push(`  ${dDate}-kuni: <b>${formatMoney(d.money.sotuv)}</b> so'm · ${d.sales.closedOrders} buyurtma`);
      });
    }

    return lines.join('\n');
  },

  formatDebtsMessage(debts: Array<any>): string {
    const lines: string[] = [];
    lines.push(`💳 <b>Ochiq qarzlar (${debts.length} ta)</b>`);
    lines.push('');
    if (debts.length === 0) {
      lines.push('Hech qanday ochiq qarz topilmadi. ✅');
      return lines.join('\n');
    }
    const totalOutstanding = debts.reduce(
      (sum: number, d: any) => sum + Number(d.remainingAmount ?? 0),
      0,
    );
    lines.push(`Jami qoldiq: <b>${formatMoney(totalOutstanding)}</b> so'm`);
    lines.push('');
    const top = [...debts]
      .sort((a: any, b: any) => Number(b.remainingAmount) - Number(a.remainingAmount))
      .slice(0, 10);
    lines.push('━━━━━━━━━━━━━━━━━━━━');
    top.forEach((d: any, idx: number) => {
      const phone = d.debtorPhone ? ` (${esc(d.debtorPhone)})` : '';
      const status = d.status === 'PARTIAL' ? ' · qisman to\'langan' : '';
      lines.push(`  ${idx + 1}. <b>${esc(d.debtorName)}</b>${phone}`);
      lines.push(`     ${formatMoney(d.remainingAmount)} so'm${status}`);
    });
    if (debts.length > top.length) {
      lines.push('');
      lines.push(`  … va yana ${debts.length - top.length} ta qarz`);
    }
    return lines.join('\n');
  },

  /** /xarajatlar: the day's Chiqim (what was paid out) and Xarajat (what reduces Foyda), both from the ledger. */
  async buildExpensesMessage(dayKey: string): Promise<string> {
    const anchor = tradingDayStart(dayKey);
    const summary = await expenseService.listByDate(anchor);
    const { money, outflow } = await reportsService.dailyLedger(dayKey);
    return this.formatExpensesMessage(anchor, summary, money, outflow.waiterPayouts);
  },

  /**
   * Chiqim, Naqd and Karta are the ledger's (they include what waiters were paid), so the lines
   * Kiritilgan - Bekor qilingan + Ofitsiantlarga berildi add up to the Chiqim printed under them.
   */
  formatExpensesMessage(
    date: Date,
    summary: any,
    money: { xarajat: string; chiqim: { naqd: string; karta: string; jami: string } },
    waiterPayouts = '0',
  ): string {
    const t = summary.totals;
    const lines: string[] = [];
    lines.push(`📤 <b>${formatDateLabel(date)} — chiqimlar</b>`);
    lines.push('');
    lines.push('━━━━━━━━━━━━━━━━━━━━');
    lines.push(`  Kiritilgan: <b>${formatMoney(t.gross)}</b> so'm`);
    if (Number(t.sameDayReversal) > 0) {
      lines.push(`  Bekor qilingan (shu kun): <b>-${formatMoney(t.sameDayReversal)}</b> so'm`);
    }
    if (Number(waiterPayouts) !== 0) {
      lines.push(`  Ofitsiantlarga berildi: <b>${formatMoney(waiterPayouts)}</b> so'm`);
    }
    lines.push(`  Chiqim: <b>${formatMoney(money.chiqim.jami)}</b> so'm`);
    lines.push(`  Naqd: ${formatMoney(money.chiqim.naqd)} so'm · Karta: ${formatMoney(money.chiqim.karta)} so'm`);
    lines.push(`  Xarajat: <b>${formatMoney(money.xarajat)}</b> so'm (foydani kamaytiradi)`);
    if (Number(t.pendingRepayable) > 0) {
      lines.push(`  ⏳ Qaytishi kutilayotgan avans: <b>${formatMoney(t.pendingRepayable)}</b> so'm`);
    }
    lines.push('');

    if (Array.isArray(summary.byCategory) && summary.byCategory.length > 0) {
      const cats = [...summary.byCategory]
        .filter((c: any) => Number(c.amount) > 0)
        .sort((a: any, b: any) => Number(b.amount) - Number(a.amount));
      if (cats.length > 0) {
        lines.push('━━━━━━━━━━━━━━━━━━━━');
        lines.push(`<b>Turkumlar bo'yicha</b>`);
        cats.forEach((c: any) => {
          lines.push(`  • ${esc(c.categoryName)}: <b>${formatMoney(c.amount)}</b> so'm`);
        });
        lines.push('');
      }
    }

    if (Array.isArray(summary.items) && summary.items.length > 0) {
      const recent = summary.items.slice(0, 8);
      lines.push('━━━━━━━━━━━━━━━━━━━━');
      lines.push(`<b>So'nggi yozuvlar</b>`);
      recent.forEach((it: any) => {
        const card = it.paymentMethod === 'CARD' ? '💳 ' : '';
        const flag = it.status === 'REVERSED' ? '🚫 ' : it.repayable ? '⏳ ' : '';
        lines.push(`  ${card}${flag}${esc(it.reason)} — <b>${formatMoney(it.amount)}</b> so'm`);
      });
      if (summary.items.length > recent.length) {
        lines.push(`  … va yana ${summary.items.length - recent.length} ta yozuv`);
      }
    }

    return lines.join('\n');
  },

  /**
   * Inventory view — counted FOOD items sorted by stockCount ascending
   * (uncounted items, stockCount NULL, sort first via the -1 sentinel).
   * Replaces the old FIFO ingredient view (currentStock/varianceThreshold)
   * now that stock is a per-item porsiya count (count-based inventory
   * refactor).
   */
  formatStockMessage(
    items: Array<{ name: string; categoryName: string; stockCount: number | null; costPrice: string | null }>,
  ): string[] {
    if (items.length === 0) {
      return ['📦 <b>Omborxona</b>\n\nSanaladigan taom yo\'q.'];
    }
    const sorted = [...items].sort((a, b) => (a.stockCount ?? -1) - (b.stockCount ?? -1));
    const lines = sorted.map((i) => {
      const count = i.stockCount === null ? '— (sanoq kiritilmagan)' : `${i.stockCount} porsiya`;
      const flag = i.stockCount !== null && i.stockCount <= 0 ? '⚠️ ' : '';
      const cost = i.costPrice ? ` · tan narx ${formatUZS(Number(i.costPrice))} so'm` : '';
      return `${flag}<b>${esc(i.name)}</b> (${esc(i.categoryName)}) — ${count}${cost}`;
    });
    return chunkTelegramLines("📦 <b>Omborxona qoldig'i</b>", lines);
  },

  /**
   * Per-waiter daily breakdown (owner). Reads reportsService.daily().perWaiter,
   * sorted by revenue. `revenue` here is net food (subtotal − discount);
   * `serviceEarned` is the waiter's ✨ service-charge share.
   */
  formatWaitersMessage(
    date: Date,
    rows: Array<any>,
    totals: { orders: number; revenue: string; serviceEarned: string },
  ): string {
    const lines: string[] = [];
    lines.push(`👥 <b>${formatDateLabel(date)} — ofitsiantlar</b>`);
    lines.push('');
    if (!Array.isArray(rows) || rows.length === 0) {
      lines.push('Bugun yopilgan buyurtma yo\'q.');
      return lines.join('\n');
    }
    const sorted = [...rows].sort((a: any, b: any) => Number(b.revenue) - Number(a.revenue));
    lines.push('━━━━━━━━━━━━━━━━━━━━');
    sorted.forEach((r: any, idx: number) => {
      lines.push(`  ${idx + 1}. <b>${esc(r.waiterName)}</b>`);
      lines.push(`     ${Number(r.orders ?? 0)} buyurtma · Sotuv ${formatMoney(r.revenue ?? '0')} so'm · ✨ ${formatMoney(r.serviceEarned ?? '0')} so'm`);
    });
    lines.push('');
    lines.push('━━━━━━━━━━━━━━━━━━━━');
    // The footer reads the payload's perWaiterTotals (the PDF's own), never a sum made here.
    lines.push(`  Jami: <b>${totals.orders}</b> buyurtma · Sotuv ${formatMoney(totals.revenue)} so'm`);
    lines.push(`  ✨ Xizmat haqi: <b>${formatMoney(totals.serviceEarned)}</b> so'm`);
    return lines.join('\n');
  },

  /**
   * Compact 7-day rollup. One row per day plus a totals line. Designed to fit
   * comfortably in a single Telegram message.
   */
  formatWeekSummary(days: Array<{ date: Date; report: any | null }>, week: any): string {
    if (days.length === 0) {
      return '📋 So\'nggi 7 kun uchun ma\'lumot yo\'q.';
    }
    const lines: string[] = [];
    const first = days[0]!.date;
    const last = days[days.length - 1]!.date;
    lines.push(`📋 <b>So'nggi 7 kun yakuni</b>  (${formatDateLabel(first)} → ${formatDateLabel(last)})`);
    lines.push('');

    lines.push('━━━━━━━━━━━━━━━━━━━━');
    lines.push('<b>Kun           Sotuv · Foyda</b>');
    days.forEach(({ date, report }) => {
      if (!report) {
        lines.push(`  ${formatDateLabel(date)} kun o'qilmadi`);
        return;
      }
      const L = report.ledger;
      const money = L.money;
      const orders = L.sales.closedCount;
      const foyda = Number(money.foyda);
      const dayLabel = formatDateLabel(date).padEnd(11, ' ');
      const sign = foyda < 0 ? '-' : '+';
      lines.push(
        `  ${dayLabel}  ${orders.toString().padStart(2, ' ')} buyurtma · ${formatMoney(money.sotuv).padStart(10, ' ')} · ${sign}${formatMoney(Math.abs(foyda))}`,
      );
    });

    // The totals are the week ledger's own (`ledgerForRange` over the seven trading days), read once.
    const total = week.money;
    lines.push('');
    lines.push('━━━━━━━━━━━━━━━━━━━━');
    lines.push('<b>📊 Jami</b>');
    lines.push(`  Buyurtmalar: <b>${week.sales.closedCount}</b> ta`);
    lines.push(`  Sotuv: <b>${formatMoney(total.sotuv)}</b> so'm`);
    lines.push(`  ✨ Xizmat haqi: <b>${formatMoney(total.xizmatHaqi)}</b> so'm`);
    lines.push(`  Kirim: <b>${formatMoney(total.kirim.jami)}</b> so'm`);
    lines.push(`  Chiqim: <b>${formatMoney(total.chiqim.jami)}</b> so'm`);
    lines.push(`  Xarajat: <b>${formatMoney(total.xarajat)}</b> so'm`);
    lines.push(`  Foyda: <b>${formatMoney(total.foyda)}</b> so'm`);
    lines.push(`  💵 Kassa: <b>${formatMoney(total.kassa)}</b> so'm (naqd)`);

    return lines.join('\n');
  },
};
