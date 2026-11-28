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
});
