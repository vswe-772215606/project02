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
