import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// The real modules reach Prisma and Telegram; a report send only needs their answers.
type Result = 'SENT' | 'BOT_OFF' | 'FAILED';
const m = vi.hoisted(() => ({
  settings: new Map<string, string>(),
  sendMessage: vi.fn<(text: string) => Promise<Result>>(),
  audit: vi.fn<(input: { action: string; metadata?: unknown }) => Promise<void>>(),
  findById: vi.fn<(id: string) => Promise<unknown>>(),
  findByDay: vi.fn<(day: string) => Promise<unknown>>(),
  markReportSent: vi.fn<(id: string, at: Date) => Promise<boolean>>(),
  unreported: vi.fn<(from: string, to: string) => Promise<unknown[]>>(),
  correctionTally: vi.fn<(start: Date, end: Date) => Promise<{ total: number; notDelivered: number }>>(),
  upsert: vi.fn<(key: string, value: string) => Promise<void>>(),
  figuresCorrected: false,
  ledger: { sales: { closedCount: 0 }, money: { kirim: { naqd: '0', karta: '0', jami: '0' }, chiqim: { naqd: '0', karta: '0', jami: '0' } } },
}));

vi.mock('./settings.service', () => ({
  settingsService: {
    get: (key: string) => m.settings.get(key),
    getBool: (key: string) => m.settings.get(key) === 'true',
    loadAll: async () => undefined,
  },
}));
vi.mock('./telegram-bot.service', () => ({
  telegramBotService: {
    sendMessage: m.sendMessage,
    formatReportMessage: () => 'DAY REPORT',
    formatMonthlyMessage: () => 'MONTH REPORT',
  },
}));
vi.mock('./audit.service', () => ({ auditService: { log: m.audit } }));
vi.mock('./reports.service', () => ({
  reportsService: {
    daily: async () => ({}),
    monthly: async () => ({}),
    dailyLedger: async () => m.ledger,
    ledgerForRange: async () => m.ledger,
  },
}));
vi.mock('./day-close.service', () => ({
  dayCloseService: { figures: async () => ({ cashIn: 45000, cashOut: 0, expected: 145000, diff: -5000, handedOver: 100000, corrected: m.figuresCorrected }) },
}));
vi.mock('../repositories/dayClose.repo', () => ({
  dayCloseRepo: { findById: m.findById, findByDay: m.findByDay, markReportSent: m.markReportSent, unreported: m.unreported, correctionTally: m.correctionTally },
}));
vi.mock('../repositories/setting.repo', () => ({ settingRepo: { upsert: m.upsert } }));
vi.mock('../repositories/user.repo', () => ({
  userRepo: { findByRole: async () => [{ id: 'owner-1', isActive: true }] },
}));

import { financeReportService } from './finance-report.service';

const close = (over: Record<string, unknown> = {}) => ({
  id: 'close-1', day: '2026-09-27',
  windowStart: new Date('2026-09-27T00:00:00Z'), closedAt: new Date('2026-09-27T18:00:00Z'),
  closedBy: { id: 'admin-1', fullName: 'Ali <b> & Vali' },
  opening: 100000, counted: 140000, carryOver: 40000, unpaidServiceAtClose: 0, expectedAtClose: 145000,
  reportSentAt: null,
  ...over,
});
const actions = () => m.audit.mock.calls.map((c) => c[0].action);
const metadata = () => m.audit.mock.calls.map((c) => c[0].metadata);

beforeEach(() => {
  m.settings.clear();
  m.settings.set('telegram_bot_token', '000000:placeholder');
  m.settings.set('owner_telegram_chat_id', '42');
  m.sendMessage.mockReset();
  m.figuresCorrected = false;
  m.audit.mockReset().mockResolvedValue(undefined);
  m.findById.mockReset().mockResolvedValue(close());
  m.findByDay.mockReset().mockResolvedValue(null);
  m.markReportSent.mockReset().mockResolvedValue(true);
  m.unreported.mockReset().mockResolvedValue([]);
  m.correctionTally.mockReset().mockResolvedValue({ total: 0, notDelivered: 0 });
  m.upsert.mockReset().mockResolvedValue(undefined);
});

describe('ownerDayReportEnabled (D21)', () => {
  it('is off without a token or a chat, on by default with both, off only when the owner says false', () => {
    expect(financeReportService.ownerDayReportEnabled()).toBe(true);
    m.settings.set('daily_report_telegram_enabled', 'false');
    expect(financeReportService.ownerDayReportEnabled()).toBe(false);
    m.settings.set('daily_report_telegram_enabled', 'true');
    m.settings.delete('owner_telegram_chat_id');
    expect(financeReportService.ownerDayReportEnabled()).toBe(false);
  });
});

describe('sendCloseReport: the close consumes what Telegram answered', () => {
  it('SENT: stamps the close as reported and logs REPORT_SENT', async () => {
    m.sendMessage.mockResolvedValue('SENT');
    expect(await financeReportService.sendCloseReport('close-1')).toBe('SENT');
    expect(m.markReportSent).toHaveBeenCalledTimes(1);
    expect(m.markReportSent.mock.calls[0]![0]).toBe('close-1');
    expect(actions()).toEqual(['REPORT_SENT']);
    expect(metadata()).toEqual([{ date: '2026-09-27', kind: 'closed', channel: 'telegram' }]);
  });

  it('BOT_OFF: not stamped, the failure is logged (a person asked for the send)', async () => {
    m.sendMessage.mockResolvedValue('BOT_OFF');
    expect(await financeReportService.sendCloseReport('close-1')).toBe('BOT_OFF');
    expect(m.markReportSent).not.toHaveBeenCalled();
    expect(metadata()).toEqual([{ date: '2026-09-27', kind: 'closed', channel: 'telegram', reason: 'bot_off' }]);
    expect(actions()).toEqual(['REPORT_SEND_FAILED']);
  });

  it('FAILED: not stamped, logged as failed', async () => {
    m.sendMessage.mockResolvedValue('FAILED');
    expect(await financeReportService.sendCloseReport('close-1')).toBe('FAILED');
    expect(m.markReportSent).not.toHaveBeenCalled();
    expect(metadata()).toEqual([{ date: '2026-09-27', kind: 'closed', channel: 'telegram', reason: 'telegram_failed' }]);
  });

  it('a close already reported is never sent twice', async () => {
    m.findById.mockResolvedValue(close({ reportSentAt: new Date() }));
    expect(await financeReportService.sendCloseReport('close-1')).toBe('SENT');
    expect(m.sendMessage).not.toHaveBeenCalled();
  });

  it('OFF without Telegram: nothing is sent or logged', async () => {
    m.settings.delete('telegram_bot_token');
    expect(await financeReportService.sendCloseReport('close-1')).toBe('OFF');
    expect(m.sendMessage).not.toHaveBeenCalled();
    expect(m.audit).not.toHaveBeenCalled();
  });

  it('the message is the day report, then the close block, with the admin name escaped', async () => {
    m.sendMessage.mockResolvedValue('SENT');
    await financeReportService.sendCloseReport('close-1');
    const text = m.sendMessage.mock.calls[0]![0];
    expect(text.startsWith("Savdo kuni: 27.09 05:00 — 28.09 05:00\nDAY REPORT\n\n━━━━")).toBe(true);
    expect(text).toContain('<b>Kun yopildi</b> — 23:00, Ali &lt;b&gt; &amp; Vali');
    expect(text).toContain("Kutilgan: <b>145 000</b> so'm");
    expect(text).toContain("  Sanoq oralig'i: 27.09 05:00 — 27.09 23:00"); // a first close: from the day's 05:00
    expect(text).not.toContain('Davr:');
    expect(text).not.toContain('Tuzatilgan');
  });

  it('K4: a day with corrections says how many, and how many did not reach the owner, under the day report', async () => {
    m.correctionTally.mockResolvedValue({ total: 3, notDelivered: 1 });
    m.sendMessage.mockResolvedValue('SENT');
    await financeReportService.sendCloseReport('close-1');
    const text = m.sendMessage.mock.calls[0]![0];
    expect(text.startsWith("Savdo kuni: 27.09 05:00 — 28.09 05:00\nDAY REPORT\nTuzatishlar: 3 ta\nShundan egasiga yetib bormagan: 1 ta\n\n━━━━")).toBe(true);
    // The trading day's own range is what is counted.
    expect(m.correctionTally).toHaveBeenCalledWith(new Date('2026-09-27T00:00:00Z'), new Date('2026-09-28T00:00:00Z'));
  });

  it('a close made after another count names its own span, always', async () => {
    m.sendMessage.mockResolvedValue('SENT');
    m.findById.mockResolvedValue(close({ windowStart: new Date('2026-09-26T18:10:00Z'), closedAt: new Date('2026-09-27T18:05:00Z') }));
    await financeReportService.sendCloseReport('close-1');
    expect(m.sendMessage.mock.calls[0]![0]).toContain("  Sanoq oralig'i: 26.09 23:10 — 27.09 23:05");
  });

  it('a close whose live figures moved says what the count stored', async () => {
    m.sendMessage.mockResolvedValue('SENT');
    m.figuresCorrected = true;
    await financeReportService.sendCloseReport('close-1');
    expect(m.sendMessage.mock.calls[0]![0].endsWith("  Tuzatilgan: sanoqdagi Kutilgan <b>145 000</b> so'm edi")).toBe(true);
  });

  it('a window that started before yesterday names both ends', async () => {
    m.sendMessage.mockResolvedValue('SENT');
    m.findById.mockResolvedValue(close({ day: '2026-10-01', windowStart: new Date('2026-09-28T18:00:00Z'), closedAt: new Date('2026-10-01T18:00:00Z') }));
    await financeReportService.sendCloseReport('close-1');
    expect(m.sendMessage.mock.calls[0]![0]).toContain("  Sanoq oralig'i: 28.09 23:00 — 01.10 23:00");
  });
});

describe('reportAfterClose: bounded, never fatal', () => {
  afterEach(() => vi.useRealTimers());

  it('a send that throws answers FAILED instead of failing the close', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    m.sendMessage.mockRejectedValue(new Error('boom'));
    expect(await financeReportService.reportAfterClose('close-1')).toBe('FAILED');
  });

  it('a send slower than 5 s answers PENDING, and still stamps the close when Telegram accepts', async () => {
    vi.useFakeTimers();
    let accept!: (r: Result) => void;
    m.sendMessage.mockImplementation(() => new Promise<Result>((resolve) => { accept = resolve; }));
    const outcome = financeReportService.reportAfterClose('close-1');
    await vi.advanceTimersByTimeAsync(5000);
    expect(await outcome).toBe('PENDING');
    expect(m.markReportSent).not.toHaveBeenCalled();
    accept('SENT');
    await vi.waitFor(() => expect(m.markReportSent).toHaveBeenCalledTimes(1));
  });
});

describe('sendMonthlyTelegramSummary: the month is marked sent only when Telegram accepted it', () => {
  const now = new Date('2026-10-01T06:00:00Z');

  it('SENT: the month marker moves and REPORT_SENT is logged', async () => {
    m.sendMessage.mockResolvedValue('SENT');
    await financeReportService.sendMonthlyTelegramSummary(now);
    expect(m.upsert).toHaveBeenCalledWith('monthly_report_last_sent_month', '2026-09');
    expect(actions()).toEqual(['REPORT_SENT']);
  });

  it('BOT_OFF: the marker stays and no failure row is written (the bot may still be starting)', async () => {
    m.sendMessage.mockResolvedValue('BOT_OFF');
    await financeReportService.sendMonthlyTelegramSummary(now);
    expect(m.upsert).not.toHaveBeenCalled();
    expect(m.audit).not.toHaveBeenCalled();
  });

  it('FAILED: the marker stays and one failure row is written', async () => {
    m.sendMessage.mockResolvedValue('FAILED');
    await financeReportService.sendMonthlyTelegramSummary(now);
    expect(m.upsert).not.toHaveBeenCalled();
    expect(m.audit.mock.calls.map((c) => c[0])).toEqual([expect.objectContaining({ action: 'REPORT_SEND_FAILED', metadata: { period: '2026-09', kind: 'monthly', reason: 'telegram_failed' } })]);
  });
});

describe('runScheduledMonthlyTelegram: the day path\'s retry rules', () => {
  afterEach(() => vi.useRealTimers());

  it('a refusal is retried at most every 10 minutes, with one failure row per attempt', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    m.settings.set('monthly_report_telegram_enabled', 'true');
    m.sendMessage.mockResolvedValue('FAILED');
    const t0 = new Date('2027-02-01T06:00:00Z'); // 11:00 on 01.02, day 1, past 09:00
    vi.setSystemTime(t0);
    await financeReportService.runScheduledMonthlyTelegram(t0);
    for (let minute = 1; minute <= 9; minute += 1) await financeReportService.runScheduledMonthlyTelegram(new Date(t0.getTime() + minute * 60_000));
    expect({ sends: m.sendMessage.mock.calls.length, failures: m.audit.mock.calls.length }).toEqual({ sends: 1, failures: 1 });
    await financeReportService.runScheduledMonthlyTelegram(new Date(t0.getTime() + 10 * 60_000 + 1));
    expect({ sends: m.sendMessage.mock.calls.length, failures: m.audit.mock.calls.length }).toEqual({ sends: 2, failures: 2 });
  });

  it('a bot that is off is retried at most every 10 minutes and writes nothing', async () => {
    m.settings.set('monthly_report_telegram_enabled', 'true');
    m.sendMessage.mockResolvedValue('BOT_OFF');
    const t0 = new Date('2027-03-01T06:00:00Z');
    await financeReportService.runScheduledMonthlyTelegram(t0);
    await financeReportService.runScheduledMonthlyTelegram(new Date(t0.getTime() + 60_000));
    expect({ sends: m.sendMessage.mock.calls.length, audit: m.audit.mock.calls.length }).toEqual({ sends: 1, audit: 0 });
    m.sendMessage.mockResolvedValue('SENT');
    await financeReportService.runScheduledMonthlyTelegram(new Date(t0.getTime() + 10 * 60_000 + 1));
    expect(m.upsert).toHaveBeenCalledWith('monthly_report_last_sent_month', '2027-02');
  });
});

describe('an audit insert that fails never undoes an accepted report', () => {
  beforeEach(() => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    m.audit.mockRejectedValue(new Error('audit down'));
  });
  afterEach(() => vi.restoreAllMocks());

  it('the close: stamped first, answers SENT, the failure is logged', async () => {
    m.sendMessage.mockResolvedValue('SENT');
    expect(await financeReportService.sendCloseReport('close-1')).toBe('SENT');
    expect(m.markReportSent).toHaveBeenCalledTimes(1);
    expect(console.error).toHaveBeenCalled();
  });

  it('the day run: the marker still moves', async () => {
    m.settings.set('daily_report_last_sent_date', '2027-01-04');
    m.findByDay.mockResolvedValue(close({ day: '2027-01-05' }));
    m.sendMessage.mockResolvedValue('SENT');
    await financeReportService.runOwnerDayReports(new Date('2027-01-06T00:01:00Z'));
    expect(m.upsert).toHaveBeenCalledWith('daily_report_last_sent_date', '2027-01-05');
    expect(m.markReportSent).toHaveBeenCalledTimes(1);
  });

  it('the month: the marker moves', async () => {
    m.sendMessage.mockResolvedValue('SENT');
    await financeReportService.sendMonthlyTelegramSummary(new Date('2027-04-01T06:00:00Z'));
    expect(m.upsert).toHaveBeenCalledWith('monthly_report_last_sent_month', '2027-03');
  });

  it('the stamp is written BEFORE the audit row', async () => {
    const order: string[] = [];
    m.audit.mockImplementation(async () => { order.push('audit'); });
    m.markReportSent.mockImplementation(async () => { order.push('stamp'); return true; });
    m.sendMessage.mockResolvedValue('SENT');
    await financeReportService.sendCloseReport('close-1');
    expect(order).toEqual(['stamp', 'audit']);
  });
});

describe('runOwnerDayReports: the marker moves only when a day duty is done (D21)', () => {
  // Each test owns its days: the retry window is module state, like the master process.
  const marker = () => m.upsert.mock.calls.filter((c) => c[0] === 'daily_report_last_sent_date').map((c) => c[1]);
  const busyDay = { sales: { closedCount: 1 }, money: { kirim: { naqd: '30000', karta: '15000', jami: '45000' }, chiqim: { naqd: '2000', karta: '0', jami: '2000' } } };
  const quietDay = { sales: { closedCount: 0 }, money: { kirim: { naqd: '0', karta: '0', jami: '0' }, chiqim: { naqd: '0', karta: '0', jami: '0' } } };
  afterEach(() => {
    vi.useRealTimers();
    m.ledger = quietDay;
  });

  it('SENT: an unclosed day with a bill is sent marked kun yopilmadi and the marker moves', async () => {
    m.settings.set('daily_report_last_sent_date', '2026-11-01');
    m.ledger = busyDay;
    m.sendMessage.mockResolvedValue('SENT');
    await financeReportService.runOwnerDayReports(new Date('2026-11-03T00:01:00Z')); // 05:01 on 03.11
    expect(m.sendMessage.mock.calls[0]![0].startsWith('<b>Kun yopilmadi</b> — kassa sanalmadi\n\nSavdo kuni: 02.11 05:00 — 03.11 05:00\nDAY REPORT')).toBe(true);
    expect(marker()).toEqual(['2026-11-02']);
    expect(metadata()).toEqual([{ date: '2026-11-02', kind: 'unclosed', channel: 'telegram' }]);
  });

  it('NONE: a quiet day sends nothing and its duty is done', async () => {
    m.settings.set('daily_report_last_sent_date', '2026-11-04');
    await financeReportService.runOwnerDayReports(new Date('2026-11-06T00:01:00Z'));
    expect(m.sendMessage).not.toHaveBeenCalled();
    expect(marker()).toEqual(['2026-11-05']);
  });

  it('BOT_OFF: one bot_off audit row for the day however many minutes it lasts, no marker; the next minute tries again', async () => {
    m.settings.set('daily_report_last_sent_date', '2026-11-07');
    m.ledger = busyDay;
    m.sendMessage.mockResolvedValue('BOT_OFF');
    await financeReportService.runOwnerDayReports(new Date('2026-11-09T00:01:00Z'));
    await financeReportService.runOwnerDayReports(new Date('2026-11-09T00:02:00Z'));
    await financeReportService.runOwnerDayReports(new Date('2026-11-09T00:03:00Z'));
    expect({ actions: actions(), metadata: metadata(), marker: marker() }).toEqual({
      actions: ['REPORT_SEND_FAILED'],
      metadata: [{ date: '2026-11-08', kind: 'day', channel: 'telegram', reason: 'bot_off' }],
      marker: [],
    });
    m.sendMessage.mockResolvedValue('SENT');
    await financeReportService.runOwnerDayReports(new Date('2026-11-09T00:04:00Z'));
    expect(marker()).toEqual(['2026-11-08']);
  });

  it('FAILED: logged, no marker, and the day waits 10 minutes before the next try', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    m.settings.set('daily_report_last_sent_date', '2026-11-10');
    m.ledger = busyDay;
    m.sendMessage.mockResolvedValue('FAILED');
    const t0 = new Date('2026-11-12T00:01:00Z');
    vi.setSystemTime(t0);
    await financeReportService.runOwnerDayReports(t0);
    expect(actions()).toEqual(['REPORT_SEND_FAILED']);
    m.sendMessage.mockResolvedValue('SENT');
    await financeReportService.runOwnerDayReports(new Date(t0.getTime() + 9 * 60 * 1000));
    expect({ sends: m.sendMessage.mock.calls.length, marker: marker() }).toEqual({ sends: 1, marker: [] });
    await financeReportService.runOwnerDayReports(new Date(t0.getTime() + 10 * 60 * 1000 + 1));
    expect({ sends: m.sendMessage.mock.calls.length, marker: marker() }).toEqual({ sends: 2, marker: ['2026-11-11'] });
  });

  it('a close not yet reported is sent as the close report and stamped', async () => {
    m.settings.set('daily_report_last_sent_date', '2026-11-13');
    m.findByDay.mockResolvedValue(close({ day: '2026-11-14' }));
    m.sendMessage.mockResolvedValue('SENT');
    await financeReportService.runOwnerDayReports(new Date('2026-11-15T00:01:00Z'));
    expect(m.markReportSent).toHaveBeenCalledTimes(1);
    expect(metadata()).toEqual([{ date: '2026-11-14', kind: 'closed', channel: 'telegram' }]);
    expect(marker()).toEqual(['2026-11-14']);
  });

  it('K1: a morning close of a day already marked done still sends its close report, once, and never a second "Kun yopilmadi"', async () => {
    m.settings.set('daily_report_last_sent_date', '2026-11-20');
    // The 05:20 count of 20.11 (made on 21.11), whose report failed at the close.
    const morning = close({ id: 'close-am', day: '2026-11-20', closedAt: new Date('2026-11-21T00:20:00Z') });
    m.unreported.mockResolvedValueOnce([morning]).mockResolvedValue([]);
    m.sendMessage.mockResolvedValue('SENT');
    await financeReportService.runOwnerDayReports(new Date('2026-11-21T00:40:00Z'));
    await financeReportService.runOwnerDayReports(new Date('2026-11-21T00:41:00Z'));
    expect(m.unreported).toHaveBeenCalledWith('2026-11-14', '2026-11-20');
    expect(m.sendMessage).toHaveBeenCalledTimes(1);
    expect(m.sendMessage.mock.calls[0]![0].startsWith('<b>Kun yopilmadi</b>')).toBe(false);
    expect(m.markReportSent).toHaveBeenCalledWith('close-am', expect.any(Date));
    expect(marker()).toEqual([]);
  });

  it('K5: a close report first sent after its day ended, with money after the count, says so and shows the after-count block', async () => {
    m.settings.set('daily_report_last_sent_date', '2026-11-21');
    m.findByDay.mockResolvedValue(close({ day: '2026-11-22' }));
    m.ledger = busyDay;
    m.sendMessage.mockResolvedValue('SENT');
    await financeReportService.runOwnerDayReports(new Date('2026-11-23T00:01:00Z'));
    const text = m.sendMessage.mock.calls[0]![0];
    expect(text.startsWith('<b>Kun yopilgan — hisobot kechikib yuborildi</b>\n\nSavdo kuni: 22.11 05:00 — 23.11 05:00\nDAY REPORT\n\n<b>Sanoqdan keyin (23:00 dan 05:00 gacha)</b>\n')).toBe(true);
    expect(text).toContain("  Kirim naqd: <b>30 000</b> so'm");
    expect(m.markReportSent).toHaveBeenCalledTimes(1);
    expect(metadata()).toEqual([{ date: '2026-11-22', kind: 'closed', channel: 'telegram' }]);
    expect(marker()).toEqual(['2026-11-22']);
  });

  it('a close already reported sends the late update only when money moved after the count', async () => {
    m.settings.set('daily_report_last_sent_date', '2026-11-16');
    m.findByDay.mockResolvedValue(close({ day: '2026-11-17', reportSentAt: new Date() }));
    await financeReportService.runOwnerDayReports(new Date('2026-11-18T00:01:00Z'));
    expect(m.sendMessage).not.toHaveBeenCalled();
    m.settings.set('daily_report_last_sent_date', '2026-11-18');
    m.findByDay.mockResolvedValue(close({ day: '2026-11-19', reportSentAt: new Date() }));
    m.ledger = busyDay;
    m.sendMessage.mockResolvedValue('SENT');
    await financeReportService.runOwnerDayReports(new Date('2026-11-20T00:01:00Z'));
    const text = m.sendMessage.mock.calls[0]![0];
    expect(text.startsWith("<b>Yangilangan hisobot — avvalgisi o'rniga</b>\n<b>Kun yopilgandan keyin o'zgardi</b>\n\nSavdo kuni: 19.11 05:00 — 20.11 05:00\nDAY REPORT\n\n<b>Sanoqdan keyin (23:00 dan 05:00 gacha)</b>\n")).toBe(true);
    // Read from the ledger payload of [closedAt, day end): naqd 30 000, karta 15 000, naqd Chiqim 2 000, one bill.
    expect(text).toContain("  Kirim naqd: <b>30 000</b> so'm\n  Kirim karta: <b>15 000</b> so'm\n  Chiqim naqd: <b>2 000</b> so'm\n  Yopilgan buyurtmalar: <b>1</b> ta");
    expect(text.indexOf('Sanoqdan keyin')).toBeLessThan(text.indexOf('Kun yopildi</b>'));
    expect(m.markReportSent).not.toHaveBeenCalled();
    expect(metadata()).toEqual([{ date: '2026-11-19', kind: 'late', channel: 'telegram' }]);
  });
});

describe('a hung Telegram call (30 s limit)', () => {
  const marker = () => m.upsert.mock.calls.filter((c) => c[0] === 'daily_report_last_sent_date').map((c) => c[1]);
  const busyDay = { sales: { closedCount: 1 }, money: { kirim: { naqd: '45000', karta: '0', jami: '45000' }, chiqim: { naqd: '0', karta: '0', jami: '0' } } };
  let accept!: (r: Result) => void;
  const hang = () => m.sendMessage.mockImplementation(() => new Promise<Result>((resolve) => { accept = resolve; }));
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    vi.useRealTimers();
    m.ledger = { sales: { closedCount: 0 }, money: { kirim: { naqd: '0', karta: '0', jami: '0' }, chiqim: { naqd: '0', karta: '0', jami: '0' } } };
  });

  it('a close report that has not answered in 30 s is FAILED and not stamped', async () => {
    hang();
    const out = financeReportService.sendCloseReport('close-1');
    await vi.advanceTimersByTimeAsync(29_999);
    expect(m.audit).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(await out).toBe('FAILED');
    expect(m.markReportSent).not.toHaveBeenCalled();
    expect(metadata()).toEqual([{ date: '2026-09-27', kind: 'closed', channel: 'telegram', reason: 'telegram_failed' }]);
  });

  it('order 1: an answer at 29 s is the answer; nothing is stamped twice', async () => {
    hang();
    const out = financeReportService.sendCloseReport('close-1');
    await vi.advanceTimersByTimeAsync(29_000);
    accept('SENT');
    expect(await out).toBe('SENT');
    await vi.advanceTimersByTimeAsync(60_000);
    expect(m.markReportSent).toHaveBeenCalledTimes(1);
    expect(actions()).toEqual(['REPORT_SENT']);
  });

  it('order 2: a send that succeeds AFTER it was declared FAILED is stamped and audited then', async () => {
    hang();
    const out = financeReportService.sendCloseReport('close-1');
    await vi.advanceTimersByTimeAsync(30_000);
    expect(await out).toBe('FAILED');
    accept('SENT');
    await vi.waitFor(() => expect(m.markReportSent).toHaveBeenCalledTimes(1));
    expect(m.markReportSent.mock.calls[0]![0]).toBe('close-1');
    await vi.waitFor(() => expect(actions()).toEqual(['REPORT_SEND_FAILED', 'REPORT_SENT']));
  });

  it('order 2: a late refusal changes nothing', async () => {
    hang();
    const out = financeReportService.sendCloseReport('close-1');
    await vi.advanceTimersByTimeAsync(30_000);
    expect(await out).toBe('FAILED');
    accept('FAILED');
    await vi.advanceTimersByTimeAsync(1_000);
    expect(m.markReportSent).not.toHaveBeenCalled();
    expect(actions()).toEqual(['REPORT_SEND_FAILED']);
  });

  it('an unclosed day whose send succeeded late is not sent again at the retry', async () => {
    m.settings.set('daily_report_last_sent_date', '2026-12-01');
    m.ledger = busyDay;
    hang();
    const t0 = new Date('2026-12-03T00:01:00Z'); // 05:01 on 03.12; the day owed is 02.12
    const first = financeReportService.runOwnerDayReports(t0);
    await vi.advanceTimersByTimeAsync(30_000);
    await first;
    expect(marker()).toEqual([]);
    accept('SENT');
    await vi.waitFor(() => expect(actions()).toEqual(['REPORT_SEND_FAILED', 'REPORT_SENT']));
    m.sendMessage.mockResolvedValue('SENT');
    await financeReportService.runOwnerDayReports(new Date(t0.getTime() + 11 * 60 * 1000));
    expect(m.sendMessage).toHaveBeenCalledTimes(1);
    expect(marker()).toEqual(['2026-12-02']);
  });

  it('one run at a time: a run asked for while one is queued or running does nothing', async () => {
    m.settings.set('daily_report_last_sent_date', '2026-12-09');
    m.ledger = busyDay;
    hang();
    const t0 = new Date('2026-12-11T00:01:00Z');
    const first = financeReportService.runOwnerDayReports(t0);
    await vi.advanceTimersByTimeAsync(1);
    for (let minute = 1; minute <= 5; minute += 1) {
      await vi.advanceTimersByTimeAsync(1_000);
      await financeReportService.runOwnerDayReports(new Date(t0.getTime() + minute * 1_000)); // returns at once
    }
    expect(m.sendMessage).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(30_000);
    await first;
    // Released: the next run goes (the failed day waits out its 10 minutes, so it sends nothing yet, but it ran).
    m.sendMessage.mockResolvedValue('SENT');
    await financeReportService.runOwnerDayReports(new Date(t0.getTime() + 11 * 60 * 1000));
    expect(m.sendMessage).toHaveBeenCalledTimes(2);
  });

  it('the monthly sender is bound by the same 30 s and the month stays unsent', async () => {
    hang();
    const out = financeReportService.sendMonthlyTelegramSummary(new Date('2026-12-01T06:00:00Z'));
    await vi.advanceTimersByTimeAsync(30_000);
    await out;
    expect(m.upsert).not.toHaveBeenCalled();
    accept('SENT');
    await vi.waitFor(() => expect(m.upsert).toHaveBeenCalledWith('monthly_report_last_sent_month', '2026-11'));
  });
});
