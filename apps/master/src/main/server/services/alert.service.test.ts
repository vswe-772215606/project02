import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

// The real modules reach Prisma and Telegram; an alert only needs their answers.
vi.mock('./settings.service', () => ({
  settingsService: {
    get: () => undefined,
    getInt: (_key: string, fallback: number) => fallback,
  },
}));

const telegram = vi.hoisted(() => ({ sendMessage: vi.fn<(text: string) => Promise<void>>() }));
vi.mock('./telegram-bot.service', () => ({ telegramBotService: telegram }));

import { alertService } from './alert.service';

/** A Telegram send that answers only when the test says so. */
function heldSend() {
  let reached!: () => void;
  const started = new Promise<void>((resolve) => {
    reached = resolve;
  });
  let fail!: (error: Error) => void;
  telegram.sendMessage.mockImplementation(() => {
    reached();
    return new Promise<void>((_resolve, reject) => {
      fail = reject;
    });
  });
  return { started, fail: (error: Error) => fail(error) };
}

const sale = { orderNumber: 'K3J9AB', debtorName: 'Karim aka', amount: 45000 };

describe('alertService: waiting for Telegram', () => {
  beforeAll(async () => {
    // Loaded once here, so the alert's own lazy import resolves from the cache.
    await import('./telegram-bot.service');
  });

  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    telegram.sendMessage.mockReset();
  });

  it('stops waiting after 5 seconds when Telegram does not answer', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const send = heldSend();
    let returned = false;
    const alert = alertService.debtSale(sale).then(() => {
      returned = true;
    });
    await send.started;

    await vi.advanceTimersByTimeAsync(4_999);
    expect(returned).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    await alert; // still waiting here would hang until the test times out
    expect(returned).toBe(true);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('did not answer in 5 s'));
  });

  it('keeps an error that arrives after the wait caught', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    const send = heldSend();
    const alert = alertService.debtWriteOff({ debtorName: 'Karim aka', amount: 45000, reason: 'Ketib qoldi' });
    await send.started;
    await vi.advanceTimersByTimeAsync(5_000);
    await alert;

    send.fail(new Error('ETIMEDOUT'));
    await vi.advanceTimersByTimeAsync(0);
    expect(errors).toHaveBeenCalledWith('[alert] send failed:', expect.objectContaining({ message: 'ETIMEDOUT' }));
  });

  it('returns as soon as Telegram answers and leaves no timer behind', async () => {
    telegram.sendMessage.mockResolvedValue(undefined);
    await alertService.debtSale(sale);
    expect(telegram.sendMessage).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe('alertService.largeDiscount (money rules §3.8)', () => {
  beforeAll(async () => {
    await import('./telegram-bot.service');
  });

  afterEach(() => {
    telegram.sendMessage.mockReset();
  });

  const big = { orderNumber: 'K3J9AB', discount: 60000, total: 30000, waiterName: 'Aziz', givenBy: 'Admin' };

  it('names the reason and who gave the discount', async () => {
    telegram.sendMessage.mockResolvedValue(undefined);
    await alertService.largeDiscount({ ...big, reason: 'Egasining mehmoni' });
    const text = telegram.sendMessage.mock.calls[0]?.[0] ?? '';
    expect(text).toContain("Chegirma: <b>60 000</b> so'm");
    expect(text).toContain('Sabab: Egasining mehmoni');
    expect(text).toContain('Bergan: Admin');
    expect(text).toContain('Ofitsiant: Aziz');
  });

  it('escapes typed text, so Telegram does not refuse the message', async () => {
    telegram.sendMessage.mockResolvedValue(undefined);
    await alertService.largeDiscount({ ...big, reason: "Mehmon <VIP> & do'st" });
    expect(telegram.sendMessage.mock.calls[0]?.[0]).toContain("Sabab: Mehmon &lt;VIP&gt; &amp; do'st");
  });
});

describe('alertService write-off messages (money rules D14)', () => {
  beforeAll(async () => {
    await import('./telegram-bot.service');
  });

  afterEach(() => {
    telegram.sendMessage.mockReset();
  });

  it('an avans write-off names the avans, the loss, the reason and who did it', async () => {
    telegram.sendMessage.mockResolvedValue(undefined);
    await alertService.avansWriteOff({ reason: 'Oshpazga avans', amount: 50000, writeOffReason: 'Ishdan ketdi', actorName: 'Admin' });
    const text = telegram.sendMessage.mock.calls[0]![0];
    for (const part of ['Avans hisobdan chiqarildi', 'Oshpazga avans', '50 000', 'Ishdan ketdi', 'Kim: Admin']) {
      expect(text).toContain(part);
    }
  });

  it('a debt write-off names the debtor, the amount, the reason and who did it', async () => {
    telegram.sendMessage.mockResolvedValue(undefined);
    await alertService.debtWriteOff({ debtorName: 'Karim aka', amount: 100000, reason: 'Shahardan ketgan', actorName: 'Admin' });
    const text = telegram.sendMessage.mock.calls[0]![0];
    for (const part of ['Qarz hisobdan chiqarildi', 'Karim aka', '100 000', 'Shahardan ketgan', 'Kim: Admin']) {
      expect(text).toContain(part);
    }
  });

  it('leaves the Kim line out when the actor is unknown', async () => {
    telegram.sendMessage.mockResolvedValue(undefined);
    await alertService.debtWriteOff({ debtorName: 'Karim aka', amount: 100000, reason: 'Shahardan ketgan' });
    expect(telegram.sendMessage.mock.calls[0]![0]).not.toContain('Kim:');
  });
});
