/* eslint-disable @typescript-eslint/no-explicit-any */
// Chegirma (F7, F8, C7) and the large-discount alert (F45, C45).
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { at, boot, buildWorld, capturePrints, openOrder, sendOrder, setClock, type Env, type World } from './harness';

const printer = capturePrints();
let env: Env;
let w: World;

beforeAll(async () => {
  env = await boot('discount');
  w = await buildWorld(env.base);
});
afterAll(async () => {
  printer.restore();
  await env?.close();
});

async function sentOrder(lines: Array<[string, number]>) {
  const id = await openOrder(w.w1, w.nextTable(), lines);
  await sendOrder(w.w1, id);
  return id;
}

describe('Chegirma', () => {
  it('[D3] the presets are gone: /api/discounts answers 404', async () => {
    const list = await w.admin.call('GET', '/api/discounts');
    const create = await w.admin.call('POST', '/api/discounts', { name: 'Katta', value: 150000 });
    expect({ list: list.status, create: create.status }).toEqual({ list: 404, create: 404 });
  });

  it('[D3] "Maksimal" is gone: no setting carries it and the owner cannot set it', async () => {
    const settings = await w.owner.get('/api/settings');
    const set = await w.owner.call('PATCH', '/api/settings', { key: 'max_discount_amount', value: '1' });
    expect({ listed: 'max_discount_amount' in settings, set: set.status }).toEqual({ listed: false, set: 403 });
  });

  it("[PRD 14 G3] a typed discount is whole so'm: a negative or fractional one is refused", async () => {
    const id = await sentOrder([[w.items.osh, 1]]); // 45 000
    const negative = await w.admin.call('POST', `/api/orders/${id}/confirm`, {
      discountAmount: -5000, discountReason: 'Xato', payments: [{ method: 'CASH', amount: 50000 }],
    });
    const fractional = await w.admin.call('POST', `/api/orders/${id}/confirm`, {
      discountAmount: 2500.5, discountReason: 'Xato', payments: [{ method: 'CASH', amount: 42500 }],
    });
    const order = await env.prisma.order.findUniqueOrThrow({ where: { id } });
    expect({ negative: negative.status, code: negative.body?.error?.code, fractional: fractional.status, status: order.status })
      .toEqual({ negative: 400, code: 'VALIDATION', fractional: 400, status: 'SENT' });
  });

  it('[D3] there is no cap: 150 000 off a 200 000 bill closes at 50 000 when a reason is given', async () => {
    const id = await sentOrder([[w.items.osh, 4], [w.items.salat, 1]]); // 200 000
    const closed = await w.admin.post(`/api/orders/${id}/confirm`, {
      discountAmount: 150000,
      discountReason: 'Egasining mehmoni',
      payments: [{ method: 'CASH', amount: 50000 }],
    });
    expect({ discount: closed.discountAmountSnapshot, total: closed.totalSnapshot, status: closed.status })
      .toEqual({ discount: 150000, total: 50000, status: 'CLOSED' });
  });

  it('[issue 15] a discount cannot be given without a reason (decision D3)', async () => {
    const id = await sentOrder([[w.items.osh, 1]]); // 45 000
    const body = { discountAmount: 5000, payments: [{ method: 'CASH', amount: 40000 }] };
    const none = await w.admin.call('POST', `/api/orders/${id}/confirm`, body);
    const blank = await w.admin.call('POST', `/api/orders/${id}/confirm`, { ...body, discountReason: '   ' });
    const payments = await env.prisma.payment.count({ where: { orderId: id } });
    const order = await env.prisma.order.findUniqueOrThrow({ where: { id } });
    expect(
      { none: none.status, code: none.body?.error?.code, message: none.body?.error?.message, blank: blank.status, payments, status: order.status },
      JSON.stringify([none.body, blank.body]),
    ).toEqual({ none: 400, code: 'VALIDATION', message: 'Chegirma sababini yozing', blank: 400, payments: 0, status: 'SENT' });
  });

  it('[D3] a reason of 200 characters inside surrounding spaces is accepted; 201 real characters are refused', async () => {
    const body = (reason: string) => ({ discountAmount: 5000, discountReason: reason, payments: [{ method: 'CASH', amount: 40000 }] });
    const refusedId = await sentOrder([[w.items.osh, 1]]); // 45 000
    const refused = await w.admin.call('POST', `/api/orders/${refusedId}/confirm`, body('x'.repeat(201)));
    const padded = '  ' + 'y'.repeat(200) + '   ';
    const acceptedId = await sentOrder([[w.items.osh, 1]]);
    const accepted = await w.admin.call('POST', `/api/orders/${acceptedId}/confirm`, body(padded));
    expect({
      refused: [refused.status, refused.body?.error?.code],
      accepted: accepted.status,
      stored: accepted.body?.discountReason,
    }, JSON.stringify([refused.body, accepted.body])).toEqual({ refused: [400, 'VALIDATION'], accepted: 200, stored: 'y'.repeat(200) });
  });

  it('[D3] the reason is stored on the bill and in its confirm audit; a bill with no discount stores none', async () => {
    const id = await sentOrder([[w.items.osh, 2]]); // 90 000
    const closed = await w.admin.post(`/api/orders/${id}/confirm`, {
      discountAmount: 10000,
      discountReason: '  Doimiy mijoz ',
      payments: [{ method: 'CASH', amount: 80000 }],
    });
    const audit = await env.prisma.auditLog.findFirstOrThrow({ where: { entityId: id, action: 'ORDER_CONFIRMED' } });
    const plainId = await sentOrder([[w.items.osh, 1]]); // 45 000, no discount
    const plain = await w.admin.post(`/api/orders/${plainId}/confirm`, {
      discountReason: 'Bekorga',
      payments: [{ method: 'CASH', amount: 45000 }],
    });
    expect({
      reason: closed.discountReason,
      total: closed.totalSnapshot,
      audit: (audit.metadata as any).discountReason,
      plain: plain.discountReason,
    }).toEqual({ reason: 'Doimiy mijoz', total: 80000, audit: 'Doimiy mijoz', plain: null });
  });

  it('control: the owner is alerted about a discount of 50 000 or more, not below', async () => {
    const spy = vi.spyOn(env.svc.telegram, 'sendMessage');
    const big = await sentOrder([[w.items.osh, 2]]); // 90 000
    await w.admin.post(`/api/orders/${big}/confirm`, { discountAmount: 60000, discountReason: 'Egasining mehmoni', payments: [{ method: 'CASH', amount: 30000 }] });
    const small = await sentOrder([[w.items.osh, 2]]);
    await w.admin.post(`/api/orders/${small}/confirm`, { discountAmount: 40000, discountReason: 'Doimiy mijoz', payments: [{ method: 'CASH', amount: 50000 }] });
    const alerts = spy.mock.calls.map((c) => String(c[0])).filter((t) => t.includes('chegirma'));
    spy.mockRestore();
    expect(alerts.length).toBe(1);
  });

  it('[D3] the large-discount alert names the reason and who gave it', async () => {
    const spy = vi.spyOn(env.svc.telegram, 'sendMessage');
    const id = await sentOrder([[w.items.osh, 2]]); // 90 000
    await w.admin.post(`/api/orders/${id}/confirm`, {
      discountAmount: 60000,
      discountReason: 'Egasining mehmoni',
      payments: [{ method: 'CASH', amount: 30000 }],
    });
    const alert = spy.mock.calls.map((c) => String(c[0])).find((t) => t.includes('chegirma')) ?? '';
    spy.mockRestore();
    expect(
      { reason: alert.includes('Sabab: Egasining mehmoni'), giver: alert.includes('Bergan: Admin'), amount: alert.includes('Chegirma: <b>60 000</b>') },
      alert,
    ).toEqual({ reason: true, giver: true, amount: true });
  });
});

describe('The audit records the discount given', () => {
  it('[D3] a typed discount above the food is audited as the clamped amount, not the typed one', async () => {
    const id = await sentOrder([[w.items.osh, 1]]); // 45 000
    const closed = await w.admin.post(`/api/orders/${id}/confirm`, {
      discountAmount: 900000,
      discountReason: 'Egasining mehmoni',
      payments: [{ method: 'CASH', amount: 0 }],
    });
    const audit = await env.prisma.auditLog.findFirstOrThrow({ where: { entityId: id, action: 'ORDER_CONFIRMED' } });
    const meta = typeof audit.metadata === 'string' ? JSON.parse(audit.metadata) : audit.metadata;
    expect({ audited: meta.discountAmount, stored: closed.discountAmountSnapshot })
      .toEqual({ audited: closed.discountAmountSnapshot, stored: 45000 });
  });
});

describe('Where the reason shows', () => {
  it('[D3] Hisobot lists the reason beside the discount', async () => {
    setClock(at('2026-09-28T12:00'));
    await w.relogin();
    const id = await sentOrder([[w.items.somsa, 5]]); // 40 000
    await w.admin.post(`/api/orders/${id}/confirm`, {
      discountAmount: 4000,
      discountReason: 'Ofitsiant xatosi',
      payments: [{ method: 'CASH', amount: 36000 }],
    });
    const report = await w.owner.get('/api/reports/daily?date=2026-09-28');
    const row = report.ordersTable.find((r: any) => r.orderId === id);
    expect({ discount: row?.discount, reason: row?.discountReason }).toEqual({ discount: '4000', reason: 'Ofitsiant xatosi' });
  });
});
