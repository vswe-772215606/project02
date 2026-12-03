import { describe, expect, it } from 'vitest';
import {
  FRESH_STOCK_DRAFT,
  amountKey,
  canSaveStock,
  countKey,
  pressStockKey,
  stockSavePayload,
  type StockDraft,
} from './stock-entry';

const typed = (verb: 'count' | 'restock', keys: string[], from: StockDraft = FRESH_STOCK_DRAFT): StockDraft =>
  keys.reduce((draft, key) => pressStockKey(verb, draft, key), from);

describe('amountKey', () => {
  it('appends digits, multiplies on 000 and drops the last digit on backspace', () => {
    expect(amountKey(0, '4')).toBe(4);
    expect(amountKey(4, '2')).toBe(42);
    expect(amountKey(42, '000')).toBe(42000);
    expect(amountKey(42, 'backspace')).toBe(4);
    expect(amountKey(4, 'backspace')).toBe(0);
  });

  it('ignores a key that is not a digit', () => {
    expect(amountKey(42, 'decimal')).toBe(42);
    expect(amountKey(42, '')).toBe(42);
  });
});

describe('countKey', () => {
  it('starts a count on the first digit, 0 included', () => {
    expect(countKey(null, '7')).toBe(7);
    expect(countKey(null, '0')).toBe(0);
  });

  it('keeps an empty count empty on 000, backspace and a non-digit', () => {
    expect(countKey(null, '000')).toBeNull();
    expect(countKey(null, 'backspace')).toBeNull();
    expect(countKey(null, 'decimal')).toBeNull();
  });

  it('goes on typing after the first digit', () => {
    expect(countKey(1, '2')).toBe(12);
    expect(countKey(12, '000')).toBe(12000);
    expect(countKey(0, '5')).toBe(5);
  });

  it('empties the count when backspace removes its last digit', () => {
    expect(countKey(12, 'backspace')).toBe(1);
    expect(countKey(1, 'backspace')).toBeNull();
    expect(countKey(0, 'backspace')).toBeNull();
  });
});

describe('Sanoq', () => {
  it('cannot be saved before anything is typed', () => {
    expect(canSaveStock('count', FRESH_STOCK_DRAFT)).toBe(false);
    expect(stockSavePayload('count', FRESH_STOCK_DRAFT, true)).toBeNull();
  });

  it('saves a typed 0 as a count of zero', () => {
    const draft = typed('count', ['0']);
    expect(canSaveStock('count', draft)).toBe(true);
    expect(stockSavePayload('count', draft, true)).toEqual({ verb: 'count', countedQty: 0 });
  });

  it('saves the typed number', () => {
    expect(stockSavePayload('count', typed('count', ['1', '5']), true)).toEqual({ verb: 'count', countedQty: 15 });
  });

  it('cannot be saved once the typed digits are erased', () => {
    expect(canSaveStock('count', typed('count', ['3', 'backspace']))).toBe(false);
  });

  it('leaves the Keldi fields alone', () => {
    expect(typed('count', ['9'])).toEqual({ ...FRESH_STOCK_DRAFT, counted: 9 });
  });
});

describe('Keldi', () => {
  it('cannot be saved with no portions', () => {
    expect(canSaveStock('restock', FRESH_STOCK_DRAFT)).toBe(false);
    expect(stockSavePayload('restock', FRESH_STOCK_DRAFT, true)).toBeNull();
  });

  it('cannot be saved with a payment and no portions', () => {
    const draft = typed('restock', ['5', '000'], { ...FRESH_STOCK_DRAFT, field: 'paid' });
    expect(draft.paid).toBe(5000);
    expect(canSaveStock('restock', draft)).toBe(false);
  });

  it('cannot be saved when the portions were erased back to 0', () => {
    expect(canSaveStock('restock', typed('restock', ['4', 'backspace']))).toBe(false);
  });

  it('saves portions alone with no payment and no cost update', () => {
    expect(stockSavePayload('restock', typed('restock', ['1', '2']), true)).toEqual({
      verb: 'restock',
      qty: 12,
      paidUzs: null,
      setCostFromPaid: false,
    });
  });

  it('types into the selected field and sends the payment', () => {
    const qty = typed('restock', ['1', '0']);
    const draft = typed('restock', ['2', '5', '0', '000'], { ...qty, field: 'paid' });
    expect(draft).toEqual({ counted: null, qty: 10, paid: 250000, field: 'paid' });
    expect(stockSavePayload('restock', draft, true)).toEqual({
      verb: 'restock',
      qty: 10,
      paidUzs: 250000,
      setCostFromPaid: true,
    });
    expect(stockSavePayload('restock', draft, false)).toEqual({
      verb: 'restock',
      qty: 10,
      paidUzs: 250000,
      setCostFromPaid: false,
    });
  });

  it('does not take a typed count for portions', () => {
    expect(canSaveStock('restock', typed('count', ['7']))).toBe(false);
  });
});
