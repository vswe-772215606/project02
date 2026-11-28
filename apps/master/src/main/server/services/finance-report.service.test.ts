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
  upsert: vi.fn<(key: string, value: string) => Promise<void>>(),
  ledger: { sales: { closedCount: 0 }, money: { kirim: { jami: '0' }, chiqim: { jami: '0' } } },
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
  dayCloseService: { figures: async () => ({ cashIn: 45000, cashOut: 0, expected: 145000, diff: -5000, handedOver: 100000, corrected: false }) },
}));
vi.mock('../repositories/dayClose.repo', () => ({
  dayCloseRepo: { findById: m.findById, findByDay: m.findByDay, markReportSent: m.markReportSent },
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
  m.audit.mockReset().mockResolvedValue(undefined);
  m.findById.mockReset().mockResolvedValue(close());
  m.findByDay.mockReset().mockResolvedValue(null);
  m.markReportSent.mockReset().mockResolvedValue(true);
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
    expect(text.startsWith('DAY REPORT\n\n━━━━')).toBe(true);
    expect(text).toContain('<b>Kun yopildi</b> — 23:00, Ali &lt;b&gt; &amp; Vali');
    expect(text).toContain("Kutilgan: <b>145 000</b> so'm");
    expect(text).not.toContain('Davr:');
  });

  it('a window that started before yesterday says Davr', async () => {
    m.sendMessage.mockResolvedValue('SENT');
    m.findById.mockResolvedValue(close({ day: '2026-10-01', windowStart: new Date('2026-09-28T18:00:00Z'), closedAt: new Date('2026-10-01T18:00:00Z') }));
    await financeReportService.sendCloseReport('close-1');
    expect(m.sendMessage.mock.calls[0]![0]).toContain('  Davr: 28.09.2026 23:00 — 01.10.2026 23:00');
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

  it.each([['BOT_OFF', 'bot_off'], ['FAILED', 'telegram_failed']] as const)('%s: the marker stays, the failure is logged', async (result, reason) => {
    m.sendMessage.mockResolvedValue(result);
    await financeReportService.sendMonthlyTelegramSummary(now);
    expect(m.upsert).not.toHaveBeenCalled();
    expect(m.audit.mock.calls.map((c) => c[0])).toEqual([expect.objectContaining({ action: 'REPORT_SEND_FAILED', metadata: { period: '2026-09', kind: 'monthly', reason } })]);
  });
});
