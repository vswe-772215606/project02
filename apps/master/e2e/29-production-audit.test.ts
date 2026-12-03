/* eslint-disable @typescript-eslint/no-explicit-any */
// Guards added after the production audit of 2026-12-02
// (docs/AUDIT_2026-12-02_v0.1.4_production.md): A1, A6, A7, A8, B7, B8, B11, C10, D3, D7, D10, D11, D12, E6, E11.
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { PrismaClient } from '@prisma/client';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Api, boot, buildWorld, capturePrints, itemState, n, openOrder, sendOrder, type Env, type World } from './harness';

const printer = capturePrints();
let env: Env;
let w: World;

beforeAll(async () => {
  env = await boot('production-audit');
  w = await buildWorld(env.base);
});
afterAll(async () => {
  printer.restore();
  await env?.close();
});

const create = (api: World['w1'], tableId: string) => api.call('POST', '/api/orders', { orderType: 'DINE_IN', tableId });

describe('[A6] one open order per table', () => {
  it('a second order on a table that has a draft is refused, in Uzbek', async () => {
    const table = w.nextTable();
    expect((await create(w.w1, table)).status).toBe(201);
    const second = await create(w.w2, table);
    expect([second.status, second.body.error.code, second.body.error.message])
      .toEqual([409, 'CONFLICT', 'Bu stolda ochiq buyurtma bor']);
  });

  it('a sent order holds its table too, and a closed or cancelled one frees it', async () => {
    const table = w.nextTable();
    const id = await openOrder(w.w1, table, [[w.items.choy, 1]]);
    await sendOrder(w.w1, id);
    expect((await create(w.w2, table)).status).toBe(409);

    await w.admin.post(`/api/orders/${id}/confirm`, { payments: [{ method: 'CASH', amount: 5000 }] });
    const next = await create(w.w2, table);
    expect(next.status).toBe(201);

    await w.w2.post(`/api/orders/${next.body.id}/cancel`, { reason: 'Mehmon ketdi' });
    expect((await create(w.w1, table)).status).toBe(201);
  });

  it('two waiters opening one free table at the same moment: exactly one order is made', async () => {
    const table = w.nextTable();
    const results = await Promise.all([create(w.w1, table), create(w.w2, table), create(w.w1, table), create(w.w2, table)]);
    expect(results.map((r) => r.status).sort()).toEqual([201, 409, 409, 409]);
    const open = await env.prisma.order.count({ where: { tableId: table, status: { in: ['DRAFT', 'SENT'] } } });
    expect(open).toBe(1);
  });

  it('an order cannot be moved onto a table that has one; moving to a free table works', async () => {
    const [from, busy, free] = [w.nextTable(), w.nextTable(), w.nextTable()];
    const id = await openOrder(w.w1, from, [[w.items.choy, 1]]);
    await openOrder(w.w2, busy, [[w.items.choy, 1]]);

    const refused = await w.w1.call('POST', `/api/orders/${id}/transfer`, { tableId: busy });
    expect([refused.status, refused.body.error.message]).toEqual([409, 'Bu stolda ochiq buyurtma bor']);

    const moved = await w.w1.post(`/api/orders/${id}/transfer`, { tableId: free });
    expect(moved.tableId).toBe(free);
    // the table it left is free again
    expect((await create(w.w2, from)).status).toBe(201);
  });

  it('takeaway orders have no table and are never refused for one', async () => {
    const a = await w.w1.call('POST', '/api/orders', { orderType: 'TAKEAWAY' });
    const b = await w.w1.call('POST', '/api/orders', { orderType: 'TAKEAWAY' });
    expect([a.status, b.status]).toEqual([201, 201]);
  });
});

describe("[A7] a waiter's own list is the open orders, not the whole history", () => {
  it('DRAFT and SENT come back; CLOSED and CANCELED do not — with and without mine=true', async () => {
    const draft = await openOrder(w.w2, w.nextTable(), [[w.items.choy, 1]]);
    const sent = await openOrder(w.w2, w.nextTable(), [[w.items.choy, 1]]);
    await sendOrder(w.w2, sent);
    const closed = await openOrder(w.w2, w.nextTable(), [[w.items.choy, 1]]);
    await sendOrder(w.w2, closed);
    await w.admin.post(`/api/orders/${closed}/confirm`, { payments: [{ method: 'CASH', amount: 5000 }] });
    const canceled = await openOrder(w.w2, w.nextTable(), [[w.items.choy, 1]]);
    await w.w2.post(`/api/orders/${canceled}/cancel`, { reason: 'Mehmon ketdi' });

    for (const path of ['/api/orders?mine=true', '/api/orders']) {
      const rows: any[] = await w.w2.get(path);
      const ids = rows.map((o) => o.id);
      expect(rows.every((o) => o.status === 'DRAFT' || o.status === 'SENT'), path).toBe(true);
      expect([ids.includes(draft), ids.includes(sent), ids.includes(closed), ids.includes(canceled)], path)
        .toEqual([true, true, false, false]);
    }
  });

  it('the list carries only the asking waiter\'s orders', async () => {
    const mine = await openOrder(w.w1, w.nextTable(), [[w.items.choy, 1]]);
    const rows: any[] = await w.w2.get('/api/orders?mine=true');
    expect(rows.some((o) => o.id === mine)).toBe(false);
  });

  it("a finished status is bounded to a day: today's closed bill is there, a far day has none", async () => {
    const id = await openOrder(w.w1, w.nextTable(), [[w.items.choy, 1]]);
    await sendOrder(w.w1, id);
    await w.admin.post(`/api/orders/${id}/confirm`, { payments: [{ method: 'CASH', amount: 5000 }] });

    const today: any[] = await w.w1.get('/api/orders?mine=true&status=CLOSED');
    expect(today.some((o) => o.id === id)).toBe(true);
    const longAgo: any[] = await w.w1.get('/api/orders?mine=true&status=CLOSED&date=1999-01-01');
    expect(longAgo).toEqual([]);
  });
});

describe('[B7] the "mavjud emas" switch is enforced by the server', () => {
  it('a dish switched off is refused on add, and sells again once switched on', async () => {
    const id = await openOrder(w.w1, w.nextTable(), []);
    await w.admin.patch(`/api/menu/items/${w.items.salat}/availability`, { isAvailable: false });

    const refused = await w.w1.call('POST', `/api/orders/${id}/items`, { menuItemId: w.items.salat, quantity: 1 });
    expect([refused.status, refused.body.error.code, refused.body.error.message])
      .toEqual([409, 'ITEM_UNAVAILABLE', 'Achichuk hozir mavjud emas']);
    // the admin is refused as well: the switch means "not sold now", whoever asks
    expect((await w.admin.call('POST', `/api/orders/${id}/items`, { menuItemId: w.items.salat, quantity: 1 })).status).toBe(409);

    await w.admin.patch(`/api/menu/items/${w.items.salat}/availability`, { isAvailable: true });
    expect((await w.w1.call('POST', `/api/orders/${id}/items`, { menuItemId: w.items.salat, quantity: 1 })).status).toBe(201);
  });

  it('a set with a switched-off dish is refused whole, and no stock moves', async () => {
    const combo = await w.admin.post('/api/menu/combos', {
      name: 'Audit to\'plami',
      components: [{ menuItemId: w.items.somsa, quantity: 2 }, { menuItemId: w.items.non, quantity: 1 }],
    });
    const id = await openOrder(w.w1, w.nextTable(), []);
    const before = await itemState(env, w.items.somsa);
    await w.admin.patch(`/api/menu/items/${w.items.non}/availability`, { isAvailable: false });

    const refused = await w.w1.call('POST', `/api/orders/${id}/combos`, { comboId: combo.id });
    expect([refused.status, refused.body.error.code]).toEqual([409, 'ITEM_UNAVAILABLE']);
    expect((await itemState(env, w.items.somsa)).stock).toBe(before.stock);

    await w.admin.patch(`/api/menu/items/${w.items.non}/availability`, { isAvailable: true });
    expect((await w.w1.call('POST', `/api/orders/${id}/combos`, { comboId: combo.id })).status).toBe(201);
  });
});

describe('[B8] a repeat add keeps its note', () => {
  it('same dish, different notes: separate lines; same note: one line', async () => {
    const id = await openOrder(w.w1, w.nextTable(), []);
    const add = (notes?: string) => w.w1.post(`/api/orders/${id}/items`, { menuItemId: w.items.choy, quantity: 1, notes });
    await add();
    await add();
    await add('shakarsiz');
    await add('shakarsiz');
    await add('limon bilan');

    const lines = (await w.w1.get(`/api/orders/${id}`)).lines
      .map((l: any) => [l.notes ?? null, l.quantity])
      .sort((a: any[], b: any[]) => String(a[0]).localeCompare(String(b[0])));
    expect(lines).toEqual([['limon bilan', 1], [null, 2], ['shakarsiz', 2]]);
  });
});

describe('[B11] [E11] tables', () => {
  it('a second table of the same name is a 409 in Uzbek, not a server error', async () => {
    const r = await w.admin.call('POST', '/api/tables', { name: 'Stol 1', type: 'TABLE' });
    expect([r.status, r.body.error.code, r.body.error.message]).toEqual([409, 'CONFLICT', 'Bu nomli stol allaqachon bor']);
  });

  it('renaming a table to a name in use is the same 409', async () => {
    const r = await w.admin.call('PATCH', `/api/tables/${w.tables[1]}`, { name: 'Stol 1' });
    expect([r.status, r.body.error.code]).toEqual([409, 'CONFLICT']);
  });

  it('a table with an open order cannot be deactivated; once the order is gone it can', async () => {
    const table = (await w.admin.post('/api/tables', { name: 'Audit stoli', type: 'TABLE' })).id as string;
    const id = await openOrder(w.w1, table, [[w.items.choy, 1]]);

    const refused = await w.admin.call('PATCH', `/api/tables/${table}`, { isActive: false });
    expect([refused.status, refused.body.error.message])
      .toEqual([409, 'Bu stolda ochiq buyurtma bor. Avval buyurtmani yoping.']);
    // other edits of a busy table still work
    expect((await w.admin.call('PATCH', `/api/tables/${table}`, { displayOrder: 5 })).status).toBe(200);

    await w.w1.post(`/api/orders/${id}/cancel`, { reason: 'Mehmon ketdi' });
    expect((await w.admin.patch(`/api/tables/${table}`, { isActive: false })).isActive).toBe(false);
  });

  it('an unknown table is still a 404', async () => {
    expect((await w.admin.call('PATCH', '/api/tables/no-such-table', { isActive: false })).status).toBe(404);
  });
});

describe("[E6] the waiter apps' empty-draft cancel is checked against the real lines", () => {
  it('a draft that has a dish is not cancelled by it, and its stock stays taken', async () => {
    const id = await openOrder(w.w1, w.nextTable(), [[w.items.somsa, 3]]);
    const before = await itemState(env, w.items.somsa);

    for (const reason of ["Bo'sh qoralama", "Bo'sh qoralama avtomatik bekor qilindi"]) {
      const r = await w.w1.call('POST', `/api/orders/${id}/cancel`, { reason });
      expect([r.status, r.body.error.code], reason).toEqual([409, 'CONFLICT']);
    }
    expect((await w.w1.get(`/api/orders/${id}`)).status).toBe('DRAFT');
    expect((await itemState(env, w.items.somsa)).stock).toBe(before.stock);
  });

  it('a draft that really is empty is cancelled by it, as before', async () => {
    const id = await openOrder(w.w1, w.nextTable(), []);
    const canceled = await w.w1.post(`/api/orders/${id}/cancel`, { reason: "Bo'sh qoralama" });
    expect(canceled.status).toBe('CANCELED');
  });

  it('a draft whose only line was removed counts as empty', async () => {
    const id = await openOrder(w.w1, w.nextTable(), [[w.items.choy, 1]]);
    const line = (await w.w1.get(`/api/orders/${id}`)).lines[0];
    await w.w1.post(`/api/orders/${id}/lines/${line.id}/cancel`, {});
    expect((await w.w1.post(`/api/orders/${id}/cancel`, { reason: "Bo'sh qoralama" })).status).toBe('CANCELED');
  });

  it("a person's own reason still cancels a draft with dishes, returning the stock", async () => {
    const before = await itemState(env, w.items.somsa);
    const id = await openOrder(w.w1, w.nextTable(), [[w.items.somsa, 2]]);
    await w.w1.post(`/api/orders/${id}/cancel`, { reason: 'Mehmon ketdi' });
    expect((await itemState(env, w.items.somsa)).stock).toBe(before.stock);
  });
});

describe('[D3] staff records: roles and the last owner', () => {
  let second: Api;
  let secondId: string;

  beforeAll(async () => {
    const made = await w.owner.post('/api/users', { role: 'ADMIN', fullName: 'Ikkinchi admin', username: 'audit-admin', password: 'secret12' });
    secondId = made.id;
    second = await Api.login(env.base, 'audit-admin', 'secret12');
  });

  it('an admin cannot make themselves owner', async () => {
    const r = await second.call('PATCH', `/api/users/${secondId}`, { role: 'OWNER' });
    expect([r.status, r.body.error.code, r.body.error.message]).toEqual([403, 'FORBIDDEN', "Lavozimni faqat Ega o'zgartira oladi"]);
    expect((await env.prisma.user.findUniqueOrThrow({ where: { id: secondId } })).role).toBe('ADMIN');
  });

  it('an admin cannot change a waiter\'s role either, but still edits the name with the role unchanged', async () => {
    const promote = await second.call('PATCH', `/api/users/${w.waiterIds.w2}`, { role: 'ADMIN', username: 'bekzod', password: 'secret12' });
    expect(promote.status).toBe(403);
    const rename = await second.call('PATCH', `/api/users/${w.waiterIds.w2}`, { role: 'WAITER', fullName: 'Bekzod B.' });
    expect([rename.status, rename.body.fullName, rename.body.role]).toEqual([200, 'Bekzod B.', 'WAITER']);
  });

  it('the last active owner cannot be switched off or demoted through an edit', async () => {
    const ownerId = (await env.prisma.user.findFirstOrThrow({ where: { username: 'owner' } })).id;
    const off = await w.owner.call('PATCH', `/api/users/${ownerId}`, { isActive: false });
    const demote = await w.owner.call('PATCH', `/api/users/${ownerId}`, { role: 'ADMIN' });
    expect([off.status, demote.status, off.body.error.code]).toEqual([409, 409, 'CONFLICT']);
    const row = await env.prisma.user.findUniqueOrThrow({ where: { id: ownerId } });
    expect([row.role, row.isActive]).toEqual(['OWNER', true]);
    // the owner is still signed in
    expect((await w.owner.call('GET', '/api/auth/me')).status).toBe(200);
  });

  it('a role change needs the new role\'s way in: a waiter needs a PIN', async () => {
    const r = await w.owner.call('PATCH', `/api/users/${secondId}`, { role: 'WAITER', username: null });
    expect([r.status, r.body.error.code]).toEqual([400, 'VALIDATION']);
  });

  it('the owner changes a role: it is recorded, and the old session is gone', async () => {
    const r = await w.owner.call('PATCH', `/api/users/${secondId}`, { role: 'WAITER', username: null, pin: '8351' });
    expect([r.status, r.body.role]).toEqual([200, 'WAITER']);
    expect((await second.call('GET', '/api/auth/me')).status).toBe(401);
    const audit = await env.prisma.auditLog.findFirst({ where: { entityType: 'User', entityId: secondId, action: 'SETTINGS_CHANGED' } });
    expect(audit?.metadata).toMatchObject({ key: 'user.role', oldValue: 'ADMIN', newValue: 'WAITER' });
  });

  it('switching a record off through an edit ends its session and is recorded', async () => {
    const made = await w.owner.post('/api/users', { role: 'ADMIN', fullName: 'Uchinchi admin', username: 'audit-admin-3', password: 'secret12' });
    const third = await Api.login(env.base, 'audit-admin-3', 'secret12');
    expect((await w.owner.call('PATCH', `/api/users/${made.id}`, { isActive: false })).status).toBe(200);
    expect((await third.call('GET', '/api/auth/me')).status).toBe(401);
    expect(await env.prisma.auditLog.count({ where: { entityId: made.id, action: 'USER_DEACTIVATED' } })).toBe(1);
  });
});

describe('[D11] one session per user, replaced in one step', () => {
  it('a second login leaves exactly one session; the first token stops working', async () => {
    await w.owner.post('/api/users', { role: 'ADMIN', fullName: 'Sessiya admin', username: 'audit-session', password: 'secret12' });
    const first = await Api.login(env.base, 'audit-session', 'secret12');
    const second = await Api.login(env.base, 'audit-session', 'secret12');
    const user = await env.prisma.user.findFirstOrThrow({ where: { username: 'audit-session' } });
    expect(await env.prisma.session.count({ where: { userId: user.id } })).toBe(1);
    expect([(await first.call('GET', '/api/auth/me')).status, (await second.call('GET', '/api/auth/me')).status]).toEqual([401, 200]);
  });
});

describe('[C10] the open-avans list and its total', () => {
  const search = (q: string) => w.admin.get(`/api/expenses/search?${q}`);

  it('fully returned avans do not push an older unpaid one off the list or out of the total', async () => {
    const before = n((await search('openRepayable=true&limit=500')).totals.pendingAvans);
    // oldest first: one unpaid avans, then three newer ones that come back in full
    const unpaid = await w.admin.post('/api/expenses', { amount: 70000, reason: 'Audit avans (ochiq)', repayable: true });
    for (let i = 1; i <= 3; i += 1) {
      const a = await w.admin.post('/api/expenses', { amount: 10000, reason: `Audit avans (qaytgan ${i})`, repayable: true });
      await w.admin.post(`/api/expenses/${a.id}/returns`, { amount: 10000 });
    }
    const page = await search('openRepayable=true&limit=1');
    expect(page.items.map((i: any) => i.id)).toEqual([unpaid.id]);
    expect(n(page.totals.pendingAvans)).toBe(before + 70000);
  });

  it('the total is over every open avans even when the page shows fewer', async () => {
    const all = await search('openRepayable=true&limit=500');
    await w.admin.post('/api/expenses', { amount: 30000, reason: 'Audit avans (ikkinchi ochiq)', repayable: true });
    const page = await search('openRepayable=true&limit=1');
    expect(page.items).toHaveLength(1);
    expect(n(page.totals.pendingAvans)).toBe(n(all.totals.pendingAvans) + 30000);
  });

  it('[N4] an avans that came back in full cannot be written off as a loss', async () => {
    const a = await w.admin.post('/api/expenses', { amount: 15000, reason: 'Audit avans (to\'liq qaytgan)', repayable: true });
    await w.admin.post(`/api/expenses/${a.id}/returns`, { amount: 15000 });
    const r = await w.admin.call('POST', `/api/expenses/${a.id}/write-off`, { reason: 'Xato bosildi' });
    expect([r.status, r.body.error.code]).toEqual([400, 'VALIDATION']);
    expect((await env.prisma.expense.findUniqueOrThrow({ where: { id: a.id } })).writtenOffAt).toBeNull();
  });
});

describe('[A1] the daily copy of the database', () => {
  let dir: string;
  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'chayxana-backup-'));
  });
  afterAll(async () => {
    const { backupService } = await import('../src/main/server/services/backup.service');
    backupService.configure(null);
    rmSync(dir, { recursive: true, force: true });
  });

  it('is not made until a folder is configured', async () => {
    const { backupService } = await import('../src/main/server/services/backup.service');
    backupService.configure(null);
    expect(await backupService.runDailyBackup()).toEqual({ made: false, reason: 'not-configured' });
  });

  it('is a whole, readable database holding the same orders, made once per trading day', async () => {
    const { backupService } = await import('../src/main/server/services/backup.service');
    backupService.configure(dir);
    const now = new Date('2026-12-02T10:00:00.000Z');
    const first = await backupService.runDailyBackup(now);
    expect(first.made).toBe(true);
    expect(readdirSync(dir)).toEqual(['master-kunlik-2026-12-02.sqlite']);
    const file = join(dir, 'master-kunlik-2026-12-02.sqlite');
    expect(readFileSync(file).subarray(0, 15).toString('latin1')).toBe('SQLite format 3');

    const copy = new PrismaClient({ datasourceUrl: `file:${file}` });
    try {
      expect([await copy.order.count(), await copy.payment.count(), await copy.user.count()])
        .toEqual([await env.prisma.order.count(), await env.prisma.payment.count(), await env.prisma.user.count()]);
    } finally {
      await copy.$disconnect();
    }

    // later the same trading day: nothing to do
    expect(await backupService.runDailyBackup(new Date('2026-12-02T18:00:00.000Z'))).toEqual({ made: false, reason: 'not-due' });
    // the next trading day gets its own file
    expect((await backupService.runDailyBackup(new Date('2026-12-03T10:00:00.000Z'))).made).toBe(true);
    expect(readdirSync(dir).sort()).toEqual(['master-kunlik-2026-12-02.sqlite', 'master-kunlik-2026-12-03.sqlite']);
  });

  it('keeps 14 days, never touches the pre-migration backups, and clears a half-written copy', async () => {
    const { backupService } = await import('../src/main/server/services/backup.service');
    for (let d = 1; d <= 16; d += 1) writeFileSync(join(dir, `master-kunlik-2026-11-${String(d).padStart(2, '0')}.sqlite`), 'old');
    writeFileSync(join(dir, 'master-before-0.2.0-20261101-101500.sqlite'), 'migration backup');
    writeFileSync(join(dir, 'master-kunlik-2026-12-04.sqlite.partial'), 'half');
    expect((await backupService.runDailyBackup(new Date('2026-12-04T10:00:00.000Z'))).made).toBe(true);

    const names = readdirSync(dir).sort();
    const daily = names.filter((x) => x.startsWith('master-kunlik-'));
    expect(daily).toHaveLength(14);
    expect([daily[0], daily[daily.length - 1]]).toEqual(['master-kunlik-2026-11-06.sqlite', 'master-kunlik-2026-12-04.sqlite']);
    expect(names.includes('master-before-0.2.0-20261101-101500.sqlite')).toBe(true);
    expect(existsSync(join(dir, 'master-kunlik-2026-12-04.sqlite.partial'))).toBe(false);
  });

  it('a folder that cannot be written fails quietly and waits before trying again', async () => {
    const { backupService } = await import('../src/main/server/services/backup.service');
    const blocked = join(dir, 'master-kunlik-2026-11-06.sqlite', 'not-a-folder');
    backupService.configure(blocked);
    const now = new Date('2026-12-05T10:00:00.000Z');
    expect(await backupService.runDailyBackup(now)).toEqual({ made: false, reason: 'failed' });
    backupService.configure(dir);
  });
});

describe('[A8] taking something off a sent bill is the admin\'s', () => {
  const REFUSED = 'Yuborilgan buyurtmadan taomni olib tashlash yoki uni bekor qilish faqat kassada (admin) bajariladi';
  const somsaLine = async (id: string) =>
    (await w.w1.get(`/api/orders/${id}`)).lines.find((l: any) => l.nameSnapshot === 'Somsa' && !l.isCanceled);
  const sentOrder = async () => {
    const id = await openOrder(w.w1, w.nextTable(), [[w.items.somsa, 3], [w.items.choy, 1]]);
    await sendOrder(w.w1, id);
    return id;
  };
  const setSwitch = (api: World['owner'], value: string) =>
    api.call('PATCH', '/api/settings', { key: 'waiter_sent_edits', value });

  it('a waiter cannot cancel their own sent order; it stays sent and its stock stays taken', async () => {
    const id = await sentOrder();
    const before = await itemState(env, w.items.somsa);
    const r = await w.w1.call('POST', `/api/orders/${id}/cancel`, { reason: 'Mehmon ketdi' });
    expect([r.status, r.body.error.code, r.body.error.message]).toEqual([403, 'FORBIDDEN', REFUSED]);
    expect((await w.w1.get(`/api/orders/${id}`)).status).toBe('SENT');
    expect((await itemState(env, w.items.somsa)).stock).toBe(before.stock);
  });

  it('a waiter cannot remove a line from it or lower a quantity, but can still add to it', async () => {
    const id = await sentOrder();
    const line = await somsaLine(id);

    const removed = await w.w1.call('POST', `/api/orders/${id}/lines/${line.id}/cancel`, { reason: 'Xato' });
    const lowered = await w.w1.call('PATCH', `/api/orders/${id}/lines/${line.id}/quantity`, { quantity: 1 });
    expect([removed.status, removed.body.error.message]).toEqual([403, REFUSED]);
    expect([lowered.status, lowered.body.error.message]).toEqual([403, REFUSED]);
    expect((await somsaLine(id)).quantity).toBe(3);

    const raised = await w.w1.call('PATCH', `/api/orders/${id}/lines/${line.id}/quantity`, { quantity: 4 });
    expect([raised.status, raised.body.quantity]).toEqual([200, 4]);
    const added = await w.w1.call('POST', `/api/orders/${id}/items`, { menuItemId: w.items.osh, quantity: 1 });
    expect(added.status).toBeLessThan(300);
  });

  it('nothing changes for a draft: the waiter removes, lowers and cancels alone', async () => {
    const id = await openOrder(w.w1, w.nextTable(), [[w.items.somsa, 3], [w.items.choy, 1]]);
    const line = await somsaLine(id);
    expect((await w.w1.patch(`/api/orders/${id}/lines/${line.id}/quantity`, { quantity: 2 })).quantity).toBe(2);
    await w.w1.post(`/api/orders/${id}/lines/${line.id}/cancel`, {});
    expect((await w.w1.post(`/api/orders/${id}/cancel`, { reason: 'Mehmon ketdi' })).status).toBe('CANCELED');
  });

  it('the admin does all three on a sent order, and each is in the history', async () => {
    const id = await sentOrder();
    const line = await somsaLine(id);
    expect((await w.admin.patch(`/api/orders/${id}/lines/${line.id}/quantity`, { quantity: 2 })).quantity).toBe(2);
    await w.admin.post(`/api/orders/${id}/lines/${line.id}/cancel`, { reason: 'Mijoz rad etdi' });
    expect((await w.admin.post(`/api/orders/${id}/cancel`, { reason: 'Mehmon ketdi' })).status).toBe('CANCELED');

    const actions = (await env.prisma.auditLog.findMany({ where: { entityId: id }, orderBy: { createdAt: 'asc' } }))
      .map((row) => row.action);
    expect(actions).toEqual(expect.arrayContaining(['ORDER_LINE_CHANGED', 'ORDER_LINE_REMOVED', 'ORDER_CANCELED']));
  });

  it('the waiter apps are told the rule, and only the owner can lift it', async () => {
    expect(await w.w1.get('/api/me/rules')).toEqual({ canChangeSentOrders: false });
    expect(await w.admin.get('/api/me/rules')).toEqual({ canChangeSentOrders: true });

    expect((await setSwitch(w.admin, 'true')).status).toBe(403);
    expect((await setSwitch(w.owner, 'yes')).status).toBe(400);
    expect((await setSwitch(w.owner, 'true')).status).toBe(200);
    try {
      expect(await w.w1.get('/api/me/rules')).toEqual({ canChangeSentOrders: true });
      const id = await sentOrder();
      const line = await somsaLine(id);
      expect((await w.w1.patch(`/api/orders/${id}/lines/${line.id}/quantity`, { quantity: 1 })).quantity).toBe(1);
      expect((await w.w1.post(`/api/orders/${id}/cancel`, { reason: 'Mehmon ketdi' })).status).toBe('CANCELED');
      // ...and what the waiter did is in the history under the waiter's own name.
      const mine = await env.prisma.auditLog.findMany({ where: { entityId: id, userId: w.waiterIds.w1 } });
      expect(mine.map((row) => row.action).sort()).toEqual(['ORDER_CANCELED', 'ORDER_LINE_CHANGED']);
    } finally {
      expect((await setSwitch(w.owner, 'false')).status).toBe(200);
    }
    expect(await w.w1.get('/api/me/rules')).toEqual({ canChangeSentOrders: false });
  });
});

describe('[A6] the database itself holds one open order per table', () => {
  it('has the index a packaged till creates at start-up', async () => {
    const rows = await env.prisma.$queryRawUnsafe<Array<{ name: string }>>(
      `SELECT name FROM sqlite_master WHERE type = 'index' AND name = 'one_active_order_per_table'`,
    );
    expect(rows).toHaveLength(1);
  });

  it('refuses a second open order written past the service; a finished order does not count', async () => {
    const table = w.nextTable();
    const id = await openOrder(w.w1, table, [[w.items.choy, 1]]);
    const first = await env.prisma.order.findUniqueOrThrow({ where: { id } });
    const plant = (status: 'DRAFT' | 'CANCELED') =>
      env.prisma.order.create({ data: { orderType: 'DINE_IN', status, waiterId: first.waiterId, tableId: table } });

    await expect(plant('DRAFT')).rejects.toMatchObject({ code: 'P2002' });
    await expect(plant('CANCELED')).resolves.toMatchObject({ status: 'CANCELED' });
  });
});

describe('[D12] a first-start password', () => {
  it('is flagged at login, so the screen can say it must be changed', async () => {
    const r = await fetch(`${env.base}/api/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username: 'admin', password: 'admin123' }),
    });
    expect([r.status, (await r.json() as any).mustChangePassword]).toEqual([200, true]);
    await w.admin.relogin(); // that login replaced the admin session the other tests hold
  });

  it('cannot be given to anyone as a new password', async () => {
    const made = await w.owner.call('POST', '/api/users', { role: 'ADMIN', fullName: 'Parol sinovi', username: 'audit-seedpw', password: 'owner123' });
    const changed = await w.owner.call('PATCH', `/api/users/${w.waiterIds.w2}`, { password: 'admin123' });
    expect([made.status, made.body.error.message]).toEqual([400, "Bu parol hammaga ma'lum — boshqasini tanlang"]);
    expect(changed.status).toBe(400);
  });
});

// After everything that needs a waiter to log in: it locks this machine's address out of PIN login.
describe('[D10] a valid PIN does not buy more guesses', () => {
  it('four wrong PINs, a right one, then one more wrong: the device is locked', async () => {
    const statuses: number[] = [];
    for (const pin of ['0101', '0202', '0303', '0404']) statuses.push((await Api.rawLoginPin(env.base, pin)).status);
    statuses.push((await Api.rawLoginPin(env.base, '5738')).status);
    statuses.push((await Api.rawLoginPin(env.base, '0505')).status);
    expect(statuses).toEqual([401, 401, 401, 401, 200, 423]);
    expect((await Api.rawLoginPin(env.base, '5738')).status).toBe(423);
  });
});

// Last in the file: it locks this machine's address out of password login.
describe('[D7] wrong passwords are counted against the device', () => {
  const login = (username: string, password: string) =>
    fetch(`${env.base}/api/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username, password }),
    }).then(async (r) => ({ status: r.status, body: await r.json() as any }));

  it('five misses, unknown usernames included, lock the device; then even the right password waits', async () => {
    const statuses: number[] = [];
    // The first miss is at a real account, from the till's own address.
    statuses.push((await login('owner', 'wrong-password')).status);
    for (let i = 0; i < 4; i += 1) statuses.push((await login(`nobody-${i}`, 'wrong-password')).status);
    expect(statuses).toEqual([401, 401, 401, 401, 423]);

    const locked = await login('owner', 'owner123');
    expect([locked.status, locked.body.error.code]).toEqual([423, 'LOCKED']);
    // No account was touched: not by guesses at names that do not exist, and not
    // by the wrong password for `owner` — the till's own screen is held back by
    // the device lock alone, so nobody can lock the owner out of their own till.
    const owner = await env.prisma.user.findFirstOrThrow({ where: { username: 'owner' } });
    expect([owner.failedLogins, owner.lockedUntil]).toEqual([0, null]);
    // sessions opened before the lock keep working
    expect((await w.owner.call('GET', '/api/auth/me')).status).toBe(200);
  });
});

