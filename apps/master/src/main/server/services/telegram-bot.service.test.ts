import { describe, expect, it, vi } from 'vitest';

// The real modules reach Prisma; the formatters under test only read their arguments.
vi.mock('./settings.service', () => ({ settingsService: { get: () => undefined } }));
vi.mock('./reports.service', () => ({ reportsService: {} }));
vi.mock('./debt.service', () => ({ debtService: {} }));
vi.mock('./expense.service', () => ({ expenseService: {} }));
vi.mock('./stock.service', () => ({ stockService: {} }));
vi.mock('./summary-workbook', () => ({ buildSummaryWorkbook: vi.fn() }));

import { telegramBotService } from './telegram-bot.service';

describe('telegram owner messages: typed names cannot break the HTML', () => {
  it('a debtor named A<b>&B is escaped, the message keeps its own <b> markup', () => {
    const text = telegramBotService.formatDebtsMessage([
      { debtorName: 'A<b>&B', debtorPhone: '+998<9>', remainingAmount: '50000', status: 'OPEN' },
    ]);
    expect(text).toContain('<b>A&lt;b&gt;&amp;B</b>');
    expect(text).toContain('+998&lt;9&gt;');
    expect(text).not.toContain('A<b>&B');
    expect(text).toContain('<b>Ochiq qarzlar (1 ta)</b>');
  });

  it('a dish named "Osh & non <maxsus>" and its category are escaped in the stock message', () => {
    const [text] = telegramBotService.formatStockMessage([
      { name: 'Osh & non <maxsus>', categoryName: 'Issiq & <ovqat>', stockCount: 0, costPrice: null },
    ]);
    expect(text).toContain('<b>Osh &amp; non &lt;maxsus&gt;</b> (Issiq &amp; &lt;ovqat&gt;)');
    expect(text).not.toContain('<maxsus>');
  });

  it('a long escaped name cut at the part limit never splits an entity', () => {
    const items = Array.from({ length: 400 }, (_, i) => ({
      name: `${'&'.repeat(i % 7)}Taom<${i}>`,
      categoryName: 'K&K',
      stockCount: i,
      costPrice: null,
    }));
    const parts = telegramBotService.formatStockMessage(items);
    expect(parts.length).toBeGreaterThan(1);
    for (const part of parts) {
      expect(part.length).toBeLessThanOrEqual(4096);
      expect(part).not.toMatch(/&(?!amp;|lt;|gt;)/);
    }
  });

  it('one very long escaped name is cut inside the limit, never inside an entity', () => {
    const parts = telegramBotService.formatStockMessage([
      { name: '&'.repeat(5000), categoryName: 'K', stockCount: 1, costPrice: null },
    ]);
    for (const part of parts) {
      expect(part.length).toBeLessThanOrEqual(4096);
      expect(part).not.toMatch(/&(?!amp;|lt;|gt;)/);
      expect(part).not.toMatch(/&[a-z]*$/m);
    }
  });
});

describe('owner outputs read their totals (K8)', () => {
  const day = (d: string) => new Date(`${d}T12:00:00+05:00`);
  it('the waiters message prints the payload\'s totals, not a sum of its rows', () => {
    const rows = [
      { waiterName: 'Aziz', orders: 2, revenue: '100000', serviceEarned: '10000' },
      { waiterName: 'Bekzod', orders: 1, revenue: '50000', serviceEarned: '5000' },
    ];
    // A total that differs from the rows' sum shows which one the message reads.
    const text = telegramBotService.formatWaitersMessage(day('2026-11-28'), rows, { orders: 7, revenue: '777000', serviceEarned: '77000' });
    expect(text).toContain("Jami: <b>7</b> buyurtma · Sotuv 777 000 so'm");
    expect(text).toContain("✨ Xizmat haqi: <b>77 000</b> so'm");
    expect(text).not.toContain('150 000');
  });

  const report = (sotuv: string, foyda: string) => ({
    ledger: { sales: { closedCount: 1 }, money: { sotuv, foyda } },
  });
  const week = {
    sales: { closedCount: 9 },
    money: { sotuv: '900000', xizmatHaqi: '90000', kirim: { jami: '990000' }, chiqim: { jami: '100000' }, xarajat: '50000', foyda: '400000', kassa: '700000' },
  };

  it('/hafta prints the week ledger\'s totals, not a sum of its days', () => {
    const text = telegramBotService.formatWeekSummary(
      [{ date: day('2026-11-27'), report: report('100000', '40000') }, { date: day('2026-11-28'), report: report('200000', '80000') }],
      week,
    );
    for (const line of ['Buyurtmalar: <b>9</b> ta', "Sotuv: <b>900 000</b> so'm", "✨ Xizmat haqi: <b>90 000</b> so'm", "Kirim: <b>990 000</b> so'm",
      "Chiqim: <b>100 000</b> so'm", "Xarajat: <b>50 000</b> so'm", "Foyda: <b>400 000</b> so'm", "💵 Kassa: <b>700 000</b> so'm (naqd)"]) {
      expect(text).toContain(line);
    }
    expect(text).not.toContain('300 000');
  });

  it('/hafta says so for a day whose read failed, instead of dropping it', () => {
    const text = telegramBotService.formatWeekSummary(
      [{ date: day('2026-11-27'), report: null }, { date: day('2026-11-28'), report: report('200000', '80000') }],
      week,
    );
    expect(text).toContain("27.11.2026 kun o'qilmadi");
    expect(text).toContain('28.11.2026');
    expect(text).toContain('(27.11.2026 → 28.11.2026)');
  });
});
