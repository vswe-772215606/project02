import { describe, expect, it } from 'vitest';
import { isSeedPassword, seedPasswordRefused } from './seed-password';

describe('the first-start passwords', () => {
  it('are recognised exactly', () => {
    expect(['owner123', 'admin123', 'Owner123', 'owner1234', ''].map(isSeedPassword)).toEqual([true, true, false, false, false]);
  });

  it('are refused from another device on a real till', () => {
    expect(seedPasswordRefused({ password: 'owner123', fromTill: false, enforce: true })).toBe(true);
  });

  it("still open the till's own screen, so the password can be changed", () => {
    expect(seedPasswordRefused({ password: 'owner123', fromTill: true, enforce: true })).toBe(false);
  });

  it('never refuse a password the owner chose', () => {
    expect(seedPasswordRefused({ password: 'chosen-by-owner', fromTill: false, enforce: true })).toBe(false);
  });

  it('are left alone on a development server', () => {
    expect(seedPasswordRefused({ password: 'admin123', fromTill: false, enforce: false })).toBe(false);
  });
});
