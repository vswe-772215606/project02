import { describe, expect, it } from 'vitest';
import { previousCostOffer } from './previous-cost';

describe('the earlier tan narx offered for a dish that has none', () => {
  it('is the figure typed before, when it is a whole amount no higher than the price', () => {
    expect(previousCostOffer('24000', '35000')).toBe('24000');
    expect(previousCostOffer('8000', '8000')).toBe('8000');
  });

  it('is nothing when the dish never had one', () => {
    expect([previousCostOffer(null, '35000'), previousCostOffer('0', '35000')]).toEqual([null, null]);
  });

  it('is nothing when it is above the price: more likely stale than a dish sold at a loss', () => {
    expect(previousCostOffer('8000', '5000')).toBeNull();
  });

  it('is nothing when it is not whole so\'m or not a number', () => {
    expect([previousCostOffer('1750.5', '3000'), previousCostOffer('abc', '3000'), previousCostOffer('-5', '3000')]).toEqual([null, null, null]);
  });
});
