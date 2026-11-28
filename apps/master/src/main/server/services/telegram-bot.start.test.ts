import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// The bot's start-up against a network that is not there yet (K3). Telegraf is replaced by a stub
// whose getMe() the test controls; every other method of the bot is a no-op.
const m = vi.hoisted(() => ({
  settings: new Map<string, string>(),
  getMe: vi.fn<() => Promise<{ username: string }>>(),
  launched: 0,
  stopped: 0,
}));

vi.mock('./settings.service', () => ({ settingsService: { get: (key: string) => m.settings.get(key) } }));
vi.mock('./reports.service', () => ({ reportsService: {} }));
vi.mock('./debt.service', () => ({ debtService: {} }));
vi.mock('./expense.service', () => ({ expenseService: {} }));
vi.mock('./stock.service', () => ({ stockService: {} }));
vi.mock('./summary-workbook', () => ({ buildSummaryWorkbook: vi.fn() }));
vi.mock('telegraf', () => {
  class Telegraf {
    telegram = { getMe: m.getMe, setMyCommands: async () => true, sendMessage: async () => ({}) };
    constructor() {
      return new Proxy(this, {
        get(target, prop) {
          if (prop in target) return (target as Record<string | symbol, unknown>)[prop];
          if (prop === 'launch') return async () => { m.launched += 1; };
          if (prop === 'stop') return () => { m.stopped += 1; };
          if (prop === 'then') return undefined;
          return () => undefined;
        },
      });
    }
  }
  const button = new Proxy({}, { get: () => () => ({}) });
  return { Telegraf, Markup: { inlineKeyboard: () => ({}), button } };
});

import { startRetryDelayMs, telegramBotService } from './telegram-bot.service';

/** Lets the pending promise chain of one start attempt run (the dynamic import of telegraf included). */
const settle = async () => {
  for (let i = 0; i < 10; i += 1) await new Promise<void>((resolve) => setImmediate(resolve));
};

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  vi.spyOn(console, 'log').mockImplementation(() => undefined);
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  m.settings.clear();
  m.settings.set('telegram_bot_token', '000000:placeholder');
  m.settings.set('owner_telegram_chat_id', '42');
  m.getMe.mockReset();
  m.launched = 0;
  m.stopped = 0;
});
afterEach(async () => {
  await telegramBotService.stop();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('startRetryDelayMs', () => {
  it('30 s, 1 min, 2 min, then every 5 min with no upper count', () => {
    expect([0, 1, 2, 3, 4, 50].map(startRetryDelayMs)).toEqual([30_000, 60_000, 120_000, 300_000, 300_000, 300_000]);
  });
});

describe('the bot starts when the network comes back (K3)', () => {
  it('a failed getMe at boot is retried on the backoff until it succeeds, then stops retrying', async () => {
    m.getMe.mockRejectedValue(new Error('ENOTFOUND api.telegram.org'));
    await telegramBotService.startWithRetry();
    await settle();
    expect({ tries: m.getMe.mock.calls.length, launched: m.launched }).toEqual({ tries: 1, launched: 0 });
    expect(await telegramBotService.sendMessage('x')).toBe('BOT_OFF');

    await vi.advanceTimersByTimeAsync(29_999);
    expect(m.getMe).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    await settle();
    expect(m.getMe).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(60_000);
    await settle();
    expect(m.getMe).toHaveBeenCalledTimes(3);
    await vi.advanceTimersByTimeAsync(120_000);
    await settle();
    expect(m.getMe).toHaveBeenCalledTimes(4);
    await vi.advanceTimersByTimeAsync(300_000);
    await settle();
    expect(m.getMe).toHaveBeenCalledTimes(5);

    m.getMe.mockResolvedValue({ username: 'chayxana_bot' });
    await vi.advanceTimersByTimeAsync(300_000);
    await settle();
    expect({ tries: m.getMe.mock.calls.length, launched: m.launched }).toEqual({ tries: 6, launched: 1 });
    expect(await telegramBotService.sendMessage('x')).toBe('SENT');
    await vi.advanceTimersByTimeAsync(3_600_000);
    expect(m.getMe).toHaveBeenCalledTimes(6);
  });

  it('removing the token stops the retries', async () => {
    m.getMe.mockRejectedValue(new Error('offline'));
    await telegramBotService.startWithRetry();
    m.settings.delete('telegram_bot_token');
    await vi.advanceTimersByTimeAsync(30_000);
    await settle();
    await vi.advanceTimersByTimeAsync(3_600_000);
    expect(m.getMe).toHaveBeenCalledTimes(1);
  });

  it('never two bots: a settings restart while a retry is pending leaves exactly one running bot', async () => {
    m.getMe.mockRejectedValue(new Error('offline'));
    await telegramBotService.startWithRetry();
    m.getMe.mockResolvedValue({ username: 'chayxana_bot' });
    telegramBotService.restart();
    await vi.advanceTimersByTimeAsync(1_500);
    await settle();
    expect(m.launched).toBe(1);
    // The retry that was pending finds the bot running and starts nothing.
    await vi.advanceTimersByTimeAsync(3_600_000);
    await settle();
    expect({ launched: m.launched, tries: m.getMe.mock.calls.length }).toEqual({ launched: 1, tries: 2 });
  });

  it('a start still waiting for getMe when a restart begins never launches a second bot', async () => {
    let answer!: (v: { username: string }) => void;
    m.getMe.mockImplementationOnce(() => new Promise((resolve) => { answer = resolve; }));
    const slow = telegramBotService.startWithRetry();
    await settle();
    m.getMe.mockResolvedValue({ username: 'chayxana_bot' });
    telegramBotService.restart();
    await vi.advanceTimersByTimeAsync(1_500);
    await settle();
    answer({ username: 'chayxana_bot' });
    await slow;
    await settle();
    expect(m.launched).toBe(1);
  });
});
