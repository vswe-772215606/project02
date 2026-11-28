import { describe, expect, it } from 'vitest';
import { costPriceError } from './menu-form';

describe('costPriceError', () => {
  it('a food dish needs one', () => {
    expect(costPriceError('FOOD', '  ')).toBe('Tan narxini kiriting');
  });
  it('above zero', () => {
    expect(costPriceError('FOOD', '0')).toBe("Tan narx 0 dan katta bo'lsin");
  });
  it('a number', () => {
    expect(costPriceError('FOOD', '12 ming')).toBe("Tan narx noto'g'ri");
  });
  it('a fraction left by a Keldi is fine (PRD 14 G3)', () => {
    expect(costPriceError('FOOD', '3333.3333333333')).toBeNull();
  });
  it('Xizmat haqi never has one', () => {
    expect(costPriceError('SERVICE', '')).toBeNull();
  });
});
