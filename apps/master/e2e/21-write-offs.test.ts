/* eslint-disable @typescript-eslint/no-explicit-any */
// Write-offs of an avans and of a debt: who is told, what a second attempt gets, and the one loss
// booked (money rules D14, D24). The ledger figures themselves are pinned by 05, 06, 92 and 93.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { alertService } from '../src/main/server/services/alert.service';
import { at, boot, buildWorld, capturePrints, n, sale, setClock, type Env, type World } from './harness';

const printer = capturePrints();
let env: Env;
let w: World;
const S = '2026-10-05';
const W = '2026-10-10';
const P = '2026-10-25';
const ledger = (day: string) => env.svc.reports.dailyLedger(day);
const expenseOf = async (day: string) => n((await ledger(day)).pnl.operatingExpense);
const answer = (r: { status: number; body: any }) => [r.status, r.body?.error?.code ?? null];
const nameOf = async (username: string) => (await env.prisma.user.findFirstOrThrow({ where: { username } })).fullName;
const avansOf = async (reason: string) => (await env.prisma.expense.findFirstOrThrow({ where: { reason } })).id;
const debtOf = async (name: string) => env.prisma.debt.findFirstOrThrow({ where: { debtorName: name } });

const avansAlert = vi.spyOn(alertService, 'avansWriteOff').mockImplementation(async () => {});
const debtAlert = vi.spyOn(alertService, 'debtWriteOff').mockImplementation(async () => {});

beforeAll(async () => {
  setClock(at(`${S}T09:00`));
  env = await boot('write-offs');
  w = await buildWorld(env.base);
  setClock(at(`${S}T10:00`));
  for (const [debtor, osh, choy, amount] of [['Karim aka', 2, 2, 100000], ['Salim aka', 1, 3, 60000], ['Juft', 1, 0, 45000], ['Ikki marta', 1, 0, 45000]] as const) {
    const lines: Array<[string, number]> = [[w.items.osh, osh]];
    if (choy) lines.push([w.items.choy, choy]);
    await sale(w, w.w1, lines, { payments: [{ method: 'DEBT', amount }], debt: { debtorName: debtor } });
  }
  setClock(at(`${S}T14:00`));
  for (const [reason, amount] of [['Oshpazga avans', 70000], ['Bozorchiga avans', 30000]] as const) {
    await w.admin.post('/api/expenses', { amount, reason, repayable: true, occurredAt: at(`${S}T14:00`).toISOString() });
  }
  setClock(at(`${S}T15:00`));
  await w.admin.post(`/api/expenses/${await avansOf('Oshpazga avans')}/returns`, { amount: 20000 });
});
afterAll(async () => {
  printer.restore();
  await env?.close();
});

describe('Avans write-off', () => {
  it('[D14] messages the owner with the loss, the reason and who wrote it off', async () => {
    setClock(at(`${W}T11:00`));
    await w.relogin();
    const before = await expenseOf(W);
    const r = await w.admin.call('POST', `/api/expenses/${await avansOf('Oshpazga avans')}/write-off`, { reason: 'Ishdan ketdi' });
    expect(r.status).toBe(200);
    expect(avansAlert).toHaveBeenCalledTimes(1);
    expect(avansAlert.mock.calls[0]![0]).toEqual({ reason: 'Oshpazga avans', amount: '50000', writeOffReason: 'Ishdan ketdi', actorName: await nameOf('admin') });
    expect(await expenseOf(W)).toBe(before + 50000);
  });

  it('[D14] two write-offs of one avans at the same moment: one lands, one alert, one loss', async () => {
    avansAlert.mockClear();
    const id = await avansOf('Bozorchiga avans');
    const before = await expenseOf(W);
    const both = await Promise.all([1, 2].map(() => w.admin.call('POST', `/api/expenses/${id}/write-off`, { reason: 'Topilmadi' })));
    expect(both.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(both.find((r) => r.status === 409)!.body.error.code).toBe('EXPENSE_ALREADY_WRITTEN_OFF');
    expect(await env.prisma.auditLog.count({ where: { action: 'EXPENSE_WRITTEN_OFF', entityId: id } })).toBe(1);
    expect(avansAlert).toHaveBeenCalledTimes(1);
    expect(await expenseOf(W)).toBe(before + 30000);
  });
});

describe('Debt write-off', () => {
  it('[D14] messages the owner, naming the owner when the owner did it', async () => {
    setClock(at(`${W}T12:30`));
    await w.relogin();
    const salim = await debtOf('Salim aka');
    const r = await w.owner.call('POST', `/api/debts/${salim.id}/write-off`, { reason: 'Shahardan ketgan' });
    expect(r.status).toBe(200);
    expect(debtAlert).toHaveBeenCalledTimes(1);
    expect(debtAlert.mock.calls[0]![0]).toEqual({ debtorName: 'Salim aka', amount: '60000', reason: 'Shahardan ketgan', actorName: await nameOf('owner') });
  });

  it('[D14] two write-offs of one debt at the same moment: one lands, one alert, one loss', async () => {
    debtAlert.mockClear();
    const juft = await debtOf('Juft');
    const before = await expenseOf(W);
    const both = await Promise.all([1, 2].map(() => w.admin.call('POST', `/api/debts/${juft.id}/write-off`, { reason: 'Shahardan ketgan' })));
    expect(both.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(both.find((r) => r.status === 409)!.body.error.code).toBe('DEBT_ALREADY_WRITTEN_OFF');
    expect(await env.prisma.auditLog.count({ where: { action: 'DEBT_WRITTEN_OFF', entityId: juft.id } })).toBe(1);
    expect(debtAlert).toHaveBeenCalledTimes(1);
    expect(await expenseOf(W)).toBe(before + 45000);
  });

  it('[D14] a debt written off, then partly paid, cannot be written off again, and says so in Uzbek', async () => {
    const ikki = await debtOf('Ikki marta');
    setClock(at(`${W}T13:00`));
    await w.relogin();
    expect((await w.admin.call('POST', `/api/debts/${ikki.id}/write-off`, { reason: 'Topilmadi' })).status).toBe(200);
    const stamped = (await debtOf('Ikki marta')).writtenOffAt;
    setClock(at(`${P}T10:00`));
    await w.relogin();
    const paid = await w.admin.call('POST', `/api/debts/${ikki.id}/repayments`, { amount: 5000, method: 'CASH' });
    expect({ status: paid.status, debt: paid.body.status, left: paid.body.remainingAmount }).toEqual({ status: 201, debt: 'WRITTEN_OFF', left: '40000' });
    const again = await w.admin.call('POST', `/api/debts/${ikki.id}/write-off`, { reason: 'Yana' });
    expect(answer(again)).toEqual([409, 'DEBT_ALREADY_WRITTEN_OFF']);
    expect(again.body.error.message).toBe('Bu qarz allaqachon hisobdan chiqarilgan');
    expect((await debtOf('Ikki marta')).writtenOffAt).toEqual(stamped);
    expect(await env.prisma.auditLog.count({ where: { action: 'DEBT_WRITTEN_OFF', entityId: ikki.id } })).toBe(1);
  });
});
