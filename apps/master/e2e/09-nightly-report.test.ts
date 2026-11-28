/* eslint-disable @typescript-eslint/no-explicit-any */
// The owner's day report (D21) on a production-seeded install.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { at, boot, buildWorld, capturePrints, sale, setClock, type Env, type World } from './harness';

const printer = capturePrints();
let env: Env;
let w: World;

beforeAll(async () => {
  setClock(at(`${A}T09:00`));
  env = await boot('nightly');
  w = await buildWorld(env.base);
});
afterAll(async () => {
  printer.restore();
  await env?.close();
});

async function setSetting(key: string, value: string) {
  await env.prisma.setting.upsert({ where: { key }, create: { key, value }, update: { value } });
  await env.svc.settings.loadAll();
}

const A = '2026-09-27';
const B = '2026-09-28';
const setTelegram = async () => {
  await setSetting('telegram_bot_token', '000000:placeholder');
  await setSetting('owner_telegram_chat_id', '42');
};
const closeDay = (body: Record<string, unknown>) => w.admin.call('POST', '/api/day-close', body);

describe("The owner's day report (D21)", () => {
  it('[D21] on by default once Telegram is configured, with nothing seeded', async () => {
    expect(env.svc.financeReport.ownerDayReportEnabled(), 'no token yet').toBe(false);
    await setTelegram();
    expect(env.svc.financeReport.ownerDayReportEnabled(), 'daily_report_telegram_enabled is not seeded on a packaged install').toBe(true);
    await setSetting('daily_report_telegram_enabled', 'false');
    expect(env.svc.financeReport.ownerDayReportEnabled()).toBe(false);
    await setSetting('daily_report_telegram_enabled', '');
  });

  it('[issue 22] a report Telegram did not accept is not recorded as sent', async () => {
    // Configured, but the bot is not running (getMe() failed at start-up).
    setClock(at(`${A}T20:00`));
    await w.relogin();
    await sale(w, w.w1, [[w.items.osh, 1]], { payments: [{ method: 'CASH', amount: 45000 }] });
    setClock(at(`${A}T23:00`));
    const r = await closeDay({ opening: 100000, counted: 140000, carryOver: 40000, expectedSeen: 145000 });
    const row = await env.prisma.dayClose.findUniqueOrThrow({ where: { day: A } });
    const sent = await env.prisma.auditLog.count({ where: { action: 'REPORT_SENT' } });
    expect({ status: r.status, report: r.body.report, reportSentAt: row.reportSentAt, sent })
      .toEqual({ status: 201, report: 'BOT_OFF', reportSentAt: null, sent: 0 });
  });

  it('[D21] closing the day sends the owner the report with the count', async () => {
    setClock(at(`${B}T12:00`));
    await w.relogin();
    await sale(w, w.w1, [[w.items.somsa, 1]], { payments: [{ method: 'CASH', amount: 8000 }] });
    const spy = vi.spyOn(env.svc.telegram, 'sendMessage').mockResolvedValue('SENT');
    setClock(at(`${B}T23:00`));
    await w.relogin();
    const r = await closeDay({ counted: 48000, carryOver: 48000, expectedSeen: 48000 });
    const msgs = spy.mock.calls.map((c) => String(c[0]));
    spy.mockRestore();
    expect(r.body.report).toBe('SENT');
    expect(msgs).toHaveLength(1);
    for (const line of ["Kutilgan: <b>48 000</b> so'm", "Sanaldi: <b>48 000</b> so'm", "Farq: <b>0</b> so'm", "Egasiga berildi: <b>0</b> so'm"]) {
      expect(msgs[0]).toContain(line);
    }
    const row = await env.prisma.dayClose.findUniqueOrThrow({ where: { day: B } });
    expect(row.reportSentAt?.toISOString()).toBe(at(`${B}T23:00`).toISOString());
    const audit = await env.prisma.auditLog.findMany({ where: { action: 'REPORT_SENT' } });
    expect(audit.map((a) => a.metadata)).toEqual([expect.objectContaining({ date: B, kind: 'closed' })]);
  });
});
