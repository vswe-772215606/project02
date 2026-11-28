import { describe, expect, it } from 'vitest';
import { lineChangeAudit } from './line-audit';

describe('lineChangeAudit', () => {
  it('an add says what came on and for how much', () => {
    expect(lineChangeAudit({ itemName: 'Somsa', unitPrice: 8000, quantityBefore: 0, quantityAfter: 2 })).toEqual({
      itemName: 'Somsa', unitPrice: 8000, quantityBefore: 0, quantityAfter: 2, amountChange: 16000,
      summary: "Somsa: 0 → 2 ta, +16 000 so'm",
    });
  });
  it('a quantity change counts only the difference', () => {
    expect(lineChangeAudit({ itemName: 'Osh', unitPrice: 45000, quantityBefore: 1, quantityAfter: 2 }).summary)
      .toBe("Osh: 1 → 2 ta, +45 000 so'm");
  });
  it('a removal is negative', () => {
    const row = lineChangeAudit({ itemName: 'Xizmat haqi', unitPrice: 5000, quantityBefore: 3, quantityAfter: 0 });
    expect({ amountChange: row.amountChange, summary: row.summary }).toEqual({ amountChange: -15000, summary: "Xizmat haqi: 3 → 0 ta, -15 000 so'm" });
  });
});
