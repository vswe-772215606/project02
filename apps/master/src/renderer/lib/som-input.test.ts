import { describe, expect, it } from 'vitest';
import { parseSom } from './som-input';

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
