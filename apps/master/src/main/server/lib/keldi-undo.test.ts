import { describe, expect, it } from 'vitest';
import { keldiUndoPlan } from './keldi-undo';

const base = { qty: 10, stockNow: 110, countedSince: false, costNow: '6000', unitCost: '6000', costSet: true, costBefore: '4000', laterCostSet: false };

describe('keldiUndoPlan', () => {
  it('takes the delivered portions back off the count', () => {
    expect(keldiUndoPlan(base)).toMatchObject({ stockAfter: 100, stockTakenBack: 10 });
  });
  it('never takes the count below zero', () => {
    expect(keldiUndoPlan({ ...base, stockNow: 4 })).toMatchObject({ stockAfter: 0, stockTakenBack: 4 });
  });
  it('leaves the count alone after a Sanoq taken since the Keldi', () => {
    expect(keldiUndoPlan({ ...base, countedSince: true })).toMatchObject({ stockAfter: 110, stockTakenBack: 0 });
  });
  it('leaves a dish that is not counted any more alone', () => {
    expect(keldiUndoPlan({ ...base, stockNow: null })).toMatchObject({ stockAfter: null, stockTakenBack: 0 });
  });
  it('puts back the tan narx the Keldi replaced', () => {
    expect(keldiUndoPlan(base)).toMatchObject({ restoreCost: true, costAfter: '4000' });
  });
  it('keeps a tan narx changed by hand since the Keldi', () => {
    expect(keldiUndoPlan({ ...base, costNow: '6500' })).toMatchObject({ restoreCost: false, costAfter: '6500' });
  });
  it('touches no tan narx when the Keldi set none', () => {
    expect(keldiUndoPlan({ ...base, costSet: false })).toMatchObject({ restoreCost: false, costAfter: '6000' });
  });
  it('puts back "no tan narx" when that is what the Keldi replaced', () => {
    expect(keldiUndoPlan({ ...base, costBefore: null })).toMatchObject({ restoreCost: true, costAfter: null });
  });
  it('keeps a tan narx a later Keldi set, even at the same price', () => {
    expect(keldiUndoPlan({ ...base, laterCostSet: true })).toMatchObject({ restoreCost: false, costAfter: '6000' });
  });
});
