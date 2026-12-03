import { describe, expect, it } from 'vitest';
import {
  ORDER_TABS,
  ORDER_TAB_LABELS,
  canCancelOrder,
  cancelErrorMessage,
  isOpenOrder,
  orderTabDate,
  type OrderStatus,
} from './order-history';

const ALL_STATUSES: OrderStatus[] = ['DRAFT', 'SENT', 'CLOSED', 'CANCELED'];

describe('ORDER_TABS', () => {
  it('opens on Yuborilgan and has a tab for every status, drafts included', () => {
    expect(ORDER_TABS[0]).toBe('SENT');
    expect([...ORDER_TABS].sort()).toEqual([...ALL_STATUSES].sort());
  });

  it('labels every tab in Uzbek', () => {
    expect(ORDER_TABS.map((status) => ORDER_TAB_LABELS[status])).toEqual([
      'Yuborilgan',
      'Qoralama',
      'Yopilgan',
      'Bekor qilingan',
    ]);
  });
});

describe('isOpenOrder', () => {
  it('is true for a draft and a sent order only', () => {
    expect(ALL_STATUSES.filter(isOpenOrder)).toEqual(['DRAFT', 'SENT']);
  });
});

describe('orderTabDate', () => {
  it('lists every open order, whatever day it was opened', () => {
    expect(orderTabDate('SENT', '2026-12-03')).toBeUndefined();
    expect(orderTabDate('DRAFT', '2026-12-03')).toBeUndefined();
  });

  it('scopes closed and cancelled orders to the trading day', () => {
    expect(orderTabDate('CLOSED', '2026-12-03')).toBe('2026-12-03');
    expect(orderTabDate('CANCELED', '2026-12-03')).toBe('2026-12-03');
  });
});

describe('canCancelOrder', () => {
  it('offers the cancel for a draft as well as a sent order', () => {
    expect(canCancelOrder('DRAFT')).toBe(true);
    expect(canCancelOrder('SENT')).toBe(true);
  });

  it('never offers it for a closed or cancelled order', () => {
    expect(canCancelOrder('CLOSED')).toBe(false);
    expect(canCancelOrder('CANCELED')).toBe(false);
  });
});

describe('cancelErrorMessage', () => {
  it("passes on the server's Uzbek text for an order that is no longer open", () => {
    expect(cancelErrorMessage({ code: 'ILLEGAL_STATE', message: 'Bu hisob allaqachon yopilgan' })).toBe(
      'Bu hisob allaqachon yopilgan',
    );
  });

  it('never shows the English text of a refusal', () => {
    expect(cancelErrorMessage({ code: 'FORBIDDEN', message: 'Forbidden' })).toMatch(/^Bu buyurtmani bekor qilib bo'lmaydi/);
    expect(cancelErrorMessage({ code: 'NOT_FOUND', message: 'Order not found' })).toBe('Buyurtma topilmadi');
    expect(cancelErrorMessage({ code: 'VALIDATION', message: 'Validation failed' })).toBe('Bekor qilish sababini yozing');
  });

  it('falls back to a plain sentence when the error carries no message', () => {
    expect(cancelErrorMessage({})).toBe("Buyurtmani bekor qilib bo'lmadi");
    expect(cancelErrorMessage({ code: 'UNKNOWN', message: '' })).toBe("Buyurtmani bekor qilib bo'lmadi");
  });
});
