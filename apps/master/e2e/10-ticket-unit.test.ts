// The Tasdiqlash ticket's own arithmetic (F6) — pure renderer logic, no server.
import { describe, expect, it } from 'vitest';
import { addLeg, fitLegsToDue, type Leg } from '../src/renderer/lib/payment-legs';
import { formatMoney } from '../src/renderer/lib/format';
import { formatMoney as orderAppMoney } from '../../order/src/renderer/lib/format';

/**
 * Mirrors OrderTicket.tsx: `due` and the effect that fits the legs to it whenever `due`
 * changes (`fitLegsToDue`). The seeded CASH leg (index 0) is the balancing leg.
 */
function ticket(foodBase: number, serviceBase: number) {
  const balancingIndex = 0;
  let discount = 0;
  let legs: Leg[] = [{ method: 'CASH', amount: foodBase + serviceBase }];
  const due = () => Math.max(foodBase - discount, 0) + serviceBase;
  const rebalance = () => {
    legs = fitLegsToDue(legs, due(), balancingIndex);
  };
  return {
    addCard() { legs = addLeg(legs, 'CARD', due(), balancingIndex); },
    addNasiya() { legs = addLeg(legs, 'DEBT', due(), balancingIndex); },
    setDiscount(v: number) { discount = Math.min(v, foodBase); rebalance(); },
    state() {
      const paid = legs.reduce((s, l) => s + l.amount, 0);
      return { due: due(), paid, farq: due() - paid, balanced: paid === due(), legs };
    },
  };
}

describe('Tasdiqlash ticket', () => {
  it('control: discount first, then + Karta — the bill stays payable', () => {
    const t = ticket(100000, 6000);
    t.setDiscount(20000);
    t.addCard();
    expect(t.state().balanced).toBe(true);
  });

  it('[issue 16] + Karta first, then a discount — the bill stays payable', () => {
    const t = ticket(100000, 6000);
    t.addCard();
    t.setDiscount(20000);
    const s = t.state();
    expect(s.balanced, `due ${s.due}, legs ${JSON.stringify(s.legs)}, Farq ${s.farq} — TASDIQLASH stays disabled`).toBe(true);
  });

  it('[issue 16] + Nasiya first, then a discount — the debt is what is owed, not more', () => {
    const t = ticket(100000, 6000);
    t.addNasiya();
    t.setDiscount(20000);
    const s = t.state();
    expect({ balanced: s.balanced, legs: s.legs }).toEqual({
      balanced: true,
      legs: [{ method: 'CASH', amount: 0 }, { method: 'DEBT', amount: 86000 }],
    });
  });
});

describe('Numbers that are not money', () => {
  it('[latent] "portions per bill" 1.50 is not rounded like money', () => {
    // reports.service.ts:180 sends avgPerOrder as "1.50"; MealSalesSection renders it through formatMoney.
    expect(formatMoney('1.50')).toBe('1.5');
  });
});

describe('Money in the order app (§4, issue 33)', () => {
  it('[issue 33] groups 1 673 000 with spaces, never commas, whatever the device locale', () => {
    expect(orderAppMoney(1673000)).toBe('1\u00a0673\u00a0000');
    expect(orderAppMoney(-40000)).toBe('-40\u00a0000');
  });
});
