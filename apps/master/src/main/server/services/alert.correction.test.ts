import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

// A correction message to the owner (K4): sent whatever the general alerts switch says, and a send
// that did not reach the owner is recorded against the correction's audit row.
type Result = 'SENT' | 'BOT_OFF' | 'FAILED';
const m = vi.hoisted(() => ({
  settings: new Map<string, string>(),
  sendMessage: vi.fn<(text: string) => Promise<Result>>(),
  audit: vi.fn<(input: { userId: string; action: string; entityType: string; entityId?: string; metadata?: unknown }) => Promise<void>>(),
}));
vi.mock('./settings.service', () => ({
  settingsService: {
    get: (key: string) => m.settings.get(key),
    getInt: (_key: string, fallback: number) => fallback,
  },
}));
vi.mock('./telegram-bot.service', () => ({ telegramBotService: { sendMessage: m.sendMessage } }));
vi.mock('./audit.service', () => ({ auditService: { log: m.audit } }));

import { alertService } from './alert.service';

const correction = {
  tradingDay: '2026-11-27', isToday: false, what: "Chiqim qo'shildi: Gaz — 50 000 so'm", actorName: 'Admin',
  before: { profit: '100000' }, after: { profit: '50000' },
};
const recount = {
  day: '2026-11-27', who: 'Admin',
  before: { counted: 200000, diff: -20000, carryOver: 0, handedOver: 200000 },
  after: { counted: 220000, diff: 0, carryOver: 0, handedOver: 220000 },
};
const record = { auditId: 'audit-1', userId: 'admin-1' };

beforeAll(async () => {
  await import('./telegram-bot.service');
});
beforeEach(() => {
  m.settings.clear();
  m.settings.set('telegram_bot_token', '000000:placeholder');
  m.settings.set('owner_telegram_chat_id', '42');
  m.sendMessage.mockReset();
  m.audit.mockReset().mockResolvedValue(undefined);
});
afterEach(() => vi.restoreAllMocks());

describe('correction messages are not gated by the general alerts switch (K4)', () => {
  it('a past-day correction and a count correction are sent with alerts_telegram_enabled false', async () => {
    m.settings.set('alerts_telegram_enabled', 'false');
    m.sendMessage.mockResolvedValue('SENT');
    await alertService.dayCorrected(correction, record);
    await alertService.dayCloseCorrected(recount, record);
    await alertService.debtSale({ orderNumber: 'K1', debtorName: 'Karim', amount: 1000 });
    expect(m.sendMessage).toHaveBeenCalledTimes(2);
  });

  it('they follow the owner-report switch instead', async () => {
    m.settings.set('daily_report_telegram_enabled', 'false');
    m.sendMessage.mockResolvedValue('SENT');
    await alertService.dayCorrected(correction, record);
    expect({ sent: m.sendMessage.mock.calls.length, audit: m.audit.mock.calls.length }).toEqual({ sent: 0, audit: 0 });
  });
});

describe('the send result of a correction message is consumed (K4)', () => {
  it('SENT: nothing is recorded', async () => {
    m.sendMessage.mockResolvedValue('SENT');
    await alertService.dayCorrected(correction, record);
    expect(m.audit).not.toHaveBeenCalled();
  });

  it('BOT_OFF: one row naming the correction\'s audit id and its trading day', async () => {
    m.sendMessage.mockResolvedValue('BOT_OFF');
    await alertService.dayCorrected(correction, record);
    expect(m.audit.mock.calls.map((c) => c[0])).toEqual([{
      userId: 'admin-1', action: 'REPORT_SEND_FAILED', entityType: 'CorrectionMessage', entityId: 'audit-1',
      metadata: { kind: 'correction', tradingDay: '2026-11-27', channel: 'telegram', reason: 'bot_off' },
    }]);
  });

  it('FAILED: the same row with reason telegram_failed, for a count correction too', async () => {
    m.sendMessage.mockResolvedValue('FAILED');
    await alertService.dayCloseCorrected(recount, { auditId: 'audit-2', userId: 'admin-1' });
    expect(m.audit.mock.calls.map((c) => c[0])).toEqual([{
      userId: 'admin-1', action: 'REPORT_SEND_FAILED', entityType: 'CorrectionMessage', entityId: 'audit-2',
      metadata: { kind: 'correction', tradingDay: '2026-11-27', channel: 'telegram', reason: 'telegram_failed' },
    }]);
  });

  it('a send that throws, or an audit insert that throws, never throws into the caller', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    m.sendMessage.mockRejectedValue(new Error('ETIMEDOUT'));
    m.audit.mockRejectedValue(new Error('db locked'));
    await expect(alertService.dayCorrected(correction, record)).resolves.toBeUndefined();
    expect(m.audit).toHaveBeenCalledTimes(1);
  });
});
