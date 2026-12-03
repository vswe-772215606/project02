import { describe, expect, it } from 'vitest';
import {
  categoryOfKind,
  countsAsXarajat,
  FOOD_PURCHASE_CATEGORY_ID,
  kindOfCategory,
  kindTag,
  mayBeRepayable,
  OPERATING_CATEGORY_ID,
  OWNER_DRAW_CATEGORY_ID,
} from './expense-kind';

describe('which Chiqim reduces profit', () => {
  it('an ordinary expense does, and so does any category the till did not build in', () => {
    expect([countsAsXarajat(OPERATING_CATEGORY_ID), countsAsXarajat('some-custom-category')]).toEqual([true, true]);
  });

  it('food bought does not: profit sees it as the tan narx of what was sold', () => {
    expect(countsAsXarajat(FOOD_PURCHASE_CATEGORY_ID)).toBe(false);
  });

  it("cash the owner took does not: it is the owner's money, not a cost", () => {
    expect(countsAsXarajat(OWNER_DRAW_CATEGORY_ID)).toBe(false);
  });
});

describe('a kind is its category', () => {
  it('round-trips the three kinds', () => {
    for (const kind of ['OPERATING', 'FOOD_PURCHASE', 'OWNER_DRAW'] as const) {
      expect(kindOfCategory(categoryOfKind(kind))).toBe(kind);
    }
  });

  it('reads an unknown category as an ordinary expense', () => {
    expect(kindOfCategory('some-custom-category')).toBe('OPERATING');
  });

  it('only an ordinary expense can be an avans', () => {
    expect((['OPERATING', 'FOOD_PURCHASE', 'OWNER_DRAW'] as const).map(mayBeRepayable)).toEqual([true, false, false]);
  });

  it("names the kind in the owner's correction message, and says nothing for an ordinary expense", () => {
    expect((['OPERATING', 'FOOD_PURCHASE', 'OWNER_DRAW'] as const).map(kindTag)).toEqual(['', ' (Mahsulot xaridi)', ' (Egasi oldi)']);
  });
});
