import { describe, expect, it } from 'vitest';

import { somAmount, somAmountOrZero, somSigned } from './money-input';

describe('somAmount', () => {
  it("takes whole so'm as a number or a string of digits", () => {
    expect(somAmount.parse(45000)).toBe(45000);
    expect(somAmount.parse('45000')).toBe(45000);
  });

  it.each([0, -30000, 99999.5, '0', '-30000', '99999.5', '1e5', '', 'abc', ' 45000', '45000 ', '045000'])('refuses %j', (value) => {
    expect(somAmount.safeParse(value).success).toBe(false);
  });

  it('keeps every accepted amount exact', () => {
    // A number up to 2 ** 53 - 1 is exact, and zod refuses the rest; a string is capped at 15 digits.
    expect(somAmount.parse(Number.MAX_SAFE_INTEGER)).toBe(Number.MAX_SAFE_INTEGER);
    expect(somAmount.parse('9'.repeat(15))).toBe(999_999_999_999_999);
    expect(somAmount.safeParse(2 ** 53).success).toBe(false);
    expect(somAmount.safeParse('9'.repeat(16)).success).toBe(false);
  });
});

describe('somAmountOrZero', () => {
  it('allows an empty amount of 0', () => {
    expect(somAmountOrZero.parse(0)).toBe(0);
    expect(somAmountOrZero.parse('0')).toBe(0);
  });

  it("takes whole so'm as a number or a string of digits", () => {
    expect(somAmountOrZero.parse(45000)).toBe(45000);
    expect(somAmountOrZero.parse('45000')).toBe(45000);
  });

  it.each([-30000, 99999.5, '-4000', '12.5', '007', '00', '1e5', '', 'abc', ' 0'])('refuses %j', (value) => {
    expect(somAmountOrZero.safeParse(value).success).toBe(false);
  });

  it('keeps every accepted amount exact', () => {
    expect(somAmountOrZero.parse(Number.MAX_SAFE_INTEGER)).toBe(Number.MAX_SAFE_INTEGER);
    expect(somAmountOrZero.parse('9'.repeat(15))).toBe(999_999_999_999_999);
    expect(somAmountOrZero.safeParse(2 ** 53).success).toBe(false);
    expect(somAmountOrZero.safeParse('9'.repeat(16)).success).toBe(false);
  });
});

describe('somSigned', () => {
  it.each([[10000, 10000], [-10000, -10000], ['10000', 10000], ['-5000', -5000]])('accepts %j', (value, expected) => {
    expect(somSigned.parse(value)).toBe(expected);
  });

  it.each([0, '0', '-0', 1000.5, '1 000', '', '1e5', 2 ** 53, '-0123'])('refuses %j', (value) => {
    expect(somSigned.safeParse(value).success).toBe(false);
  });

  it('caps a number at the same 15 digits as a string, in both signs', () => {
    expect(somSigned.parse(999_999_999_999_999)).toBe(999_999_999_999_999);
    expect(somSigned.parse(-999_999_999_999_999)).toBe(-999_999_999_999_999);
    expect(somSigned.parse('999999999999999')).toBe(999_999_999_999_999);
    expect(somSigned.parse('-999999999999999')).toBe(-999_999_999_999_999);
    for (const value of [1_000_000_000_000_000, -1_000_000_000_000_000, Number.MAX_SAFE_INTEGER, -Number.MAX_SAFE_INTEGER, '1000000000000000', '-1000000000000000']) {
      expect(somSigned.safeParse(value).success, String(value)).toBe(false);
    }
  });
});
