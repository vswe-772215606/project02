import { describe, expect, it } from 'vitest';
import { amountTextEdit, keypadAmount, MAX_AMOUNT_DIGITS, parseSom } from './som-input';

const any = { allowZero: true };
const positive = { allowZero: false };

describe('parseSom', () => {
  it('reads whole so\'m', () => {
    expect(parseSom('45000', any)).toEqual({ ok: true, value: 45000 });
  });
  it('reads a grouped figure', () => {
    expect([parseSom('45 000', any), parseSom('45 000', any)]).toEqual([{ ok: true, value: 45000 }, { ok: true, value: 45000 }]);
  });
  it('refuses a fraction with either separator', () => {
    const fraction = { ok: false, message: "Summa butun so'mda bo'lishi kerak" };
    expect([parseSom('4999.5', any), parseSom('4999,5', any)]).toEqual([fraction, fraction]);
  });
  it('refuses a negative amount', () => {
    expect(parseSom('-5000', any)).toEqual({ ok: false, message: "Summa manfiy bo'lishi mumkin emas" });
  });
  it('allows 0 only where zero is allowed', () => {
    expect([parseSom('0', any), parseSom('0', positive)])
      .toEqual([{ ok: true, value: 0 }, { ok: false, message: "Summa 0 dan katta bo'lishi kerak" }]);
  });
  it('asks for a number', () => {
    expect([parseSom('', any), parseSom('abc', any)])
      .toEqual([{ ok: false, message: 'Summani kiriting' }, { ok: false, message: "Summa raqam bo'lishi kerak" }]);
  });
  it('reads a figure grouped with a real no-break space', () => {
    expect(parseSom('45\u00a0000', any)).toEqual({ ok: true, value: 45000 });
  });
  it('accepts 15 digits, the most the server takes, and refuses 16', () => {
    const tooBig = { ok: false, message: 'Summa juda katta' };
    expect([
      parseSom('999999999999999', positive),
      parseSom('1234567890123456', any),
      parseSom('9007199254740993', any),
      parseSom('99999999999999999999', positive),
    ]).toEqual([{ ok: true, value: 999_999_999_999_999 }, tooBig, tooBig, tooBig]);
  });
  it('does not count leading zeros as digits', () => {
    expect(parseSom('0000000000000045', any)).toEqual({ ok: true, value: 45 });
  });
});

describe('amountTextEdit', () => {
  it('takes digits', () => {
    expect(amountTextEdit('150', '1500')).toBe('1500');
    expect(amountTextEdit('', '7')).toBe('7');
  });
  it('ignores a typed decimal point or comma: the key does nothing, the next digit is an ordinary digit', () => {
    expect(amountTextEdit('1500', '1500.')).toBe('1500');
    expect(amountTextEdit('1500', '1500,')).toBe('1500');
    expect(amountTextEdit('1500', '15005')).toBe('15005');
  });
  it('refuses a pasted fraction and keeps the previous text, as parseSom refuses a fraction', () => {
    expect(amountTextEdit('', '1500.5')).toBe('');
    expect(amountTextEdit('200', '1 500,50')).toBe('200');
    expect(parseSom('1500.5', { allowZero: false }).ok).toBe(false);
  });
  it('reads a pasted grouped figure', () => {
    expect(amountTextEdit('', '1 200 000')).toBe('1200000');
    expect(amountTextEdit('', '1\u00a0200\u00a0000')).toBe('1200000');
  });
  it('drops letters and signs', () => {
    expect(amountTextEdit('15', '15a')).toBe('15');
    expect(amountTextEdit('', '-5')).toBe('5');
  });
  it('caps at 12 digits: the 13th keeps the previous text', () => {
    const twelve = '9'.repeat(MAX_AMOUNT_DIGITS);
    expect(amountTextEdit('99999999999', twelve)).toBe(twelve);
    expect(amountTextEdit(twelve, `${twelve}9`)).toBe(twelve);
    expect(amountTextEdit('', '1'.repeat(30))).toBe('');
  });
  it('does not count leading zeros against the cap, and trims them', () => {
    expect(amountTextEdit('', '0000000000000045')).toBe('45');
    expect(amountTextEdit('', '000')).toBe('0');
  });
});

describe('keypadAmount', () => {
  it('adds a digit, 000 and backspace', () => {
    expect([keypadAmount(12, '3'), keypadAmount(12, '000'), keypadAmount(123, 'backspace'), keypadAmount(0, '0')]).toEqual([123, 12000, 12, 0]);
  });
  it('ignores the decimal key', () => {
    expect(keypadAmount(12, 'decimal')).toBe(12);
  });
  it('stops at 12 digits: 000 and a digit past the cap do nothing', () => {
    expect(keypadAmount(99999999999, '9')).toBe(999999999999);
    expect(keypadAmount(999999999999, '9')).toBe(999999999999);
    expect(keypadAmount(1234567890, '000')).toBe(1234567890);
    expect(keypadAmount(123456789, '000')).toBe(123456789000);
  });
});
