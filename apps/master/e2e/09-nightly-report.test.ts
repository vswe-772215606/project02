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
  const run = async (local: string) => {
    const spy = vi.spyOn(env.svc.telegram, 'sendMessage').mockResolvedValue('SENT');
    setClock(at(local));
    await env.svc.financeReport.runOwnerDayReports();
    const msgs = spy.mock.calls.map((c) => String(c[0]));
    spy.mockRestore();
    return msgs;
  };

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

  it('[D21] a close whose report Telegram refused is sent after 05:00, once', async () => {
    const first = await run(`${B}T05:01`); // day A ended at 05:00 on B
    const again = await run(`${B}T05:02`);
    const row = await env.prisma.dayClose.findUniqueOrThrow({ where: { day: A } });
    expect({ first: first.length, again: again.length, hasCount: first[0]?.includes("Kutilgan: <b>145 000</b> so'm"), sentAt: !!row.reportSentAt })
      .toEqual({ first: 1, again: 0, hasCount: true, sentAt: true });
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
    // The day section names its trading day; the close block names the count window (A's count to this one).
    for (const line of ['Savdo kuni: 28.09 05:00 — 29.09 05:00', "Sanoq oralig'i: 27.09 23:00 — 28.09 23:00", "Oraliqdagi naqd kirim: <b>8 000</b> so'm"]) {
      expect(msgs[0]).toContain(line);
    }
    for (const line of ["Kutilgan: <b>48 000</b> so'm", "Sanaldi: <b>48 000</b> so'm", "Farq: <b>0</b> so'm", "Egasiga berildi: <b>0</b> so'm"]) {
      expect(msgs[0]).toContain(line);
    }
    const row = await env.prisma.dayClose.findUniqueOrThrow({ where: { day: B } });
    expect(row.reportSentAt?.toISOString()).toBe(at(`${B}T23:00`).toISOString());
    // A's report went out at 05:01 on B (the test above); B's close adds exactly one more.
    const audit = await env.prisma.auditLog.findMany({ where: { action: 'REPORT_SENT' }, orderBy: { createdAt: 'asc' } });
    expect(audit.map((a) => a.metadata)).toEqual([
      expect.objectContaining({ date: A, kind: 'closed' }),
      expect.objectContaining({ date: B, kind: 'closed' }),
    ]);
  });

  it('[D21] a closed day already reported sends nothing more at 05:00', async () => {
    expect(await run('2026-09-29T05:01')).toEqual([]);
  });

  it('[D21] a day not closed by 05:00 is sent at 05:00, marked "kun yopilmadi"', async () => {
    setClock(at('2026-09-29T13:00'));
    await w.relogin();
    await sale(w, w.w1, [[w.items.osh, 2]], { payments: [{ method: 'CASH', amount: 90000 }] });
    const msgs = await run('2026-09-30T05:01');
    expect(msgs).toHaveLength(1);
    expect(msgs[0]!.startsWith('<b>Kun yopilmadi</b> — kassa sanalmadi')).toBe(true);
    expect(msgs[0]).toContain('29.09.2026');
  });

  it('[D21] with the till off at 05:00, the report goes at the next start', async () => {
    setClock(at('2026-09-30T12:00'));
    await w.relogin();
    await sale(w, w.w1, [[w.items.somsa, 1]], { payments: [{ method: 'CASH', amount: 8000 }] });
    // No run at 05:00 on 01.10 — the till was off. It starts at 09:00.
    const msgs = await run('2026-10-01T09:00');
    expect(msgs).toHaveLength(1);
    expect(msgs[0]).toContain('30.09.2026');
  });

  it("[issue 22] a bill closed after the day's count reaches the owner at 05:00", async () => {
    setClock(at('2026-10-01T20:00'));
    await w.relogin();
    await sale(w, w.w1, [[w.items.osh, 1]], { payments: [{ method: 'CASH', amount: 45000 }] });
    // The window runs from B's count (28.09 23:00): 90 000 + 8 000 + 45 000 = 143 000 in; Ertalab kassada 48 000.
    const spy = vi.spyOn(env.svc.telegram, 'sendMessage').mockResolvedValue('SENT');
    setClock(at('2026-10-01T23:00'));
    const r = await closeDay({ counted: 191000, carryOver: 91000, expectedSeen: 191000 });
    spy.mockRestore();
    expect(r.body.report).toBe('SENT');
    setClock(at('2026-10-01T23:30'));
    await sale(w, w.w2, [[w.items.somsa, 1]], { payments: [{ method: 'CASH', amount: 8000 }] });
    const msgs = await run('2026-10-02T05:01');
    expect(msgs).toHaveLength(1);
    const text = msgs[0]!;
    // The 05:00 message is a second full report and says it replaces the first.
    expect(text.startsWith("<b>Yangilangan hisobot — avvalgisi o'rniga</b>\n<b>Kun yopilgandan keyin o'zgardi</b>")).toBe(true);
    // Day 01.10 (05:00-05:00): the 20:00 bill (osh 45 000) and the 23:30 bill (somsa 8 000), both naqd.
    // Yopilgan buyurtmalar 2; Kirim = 45 000 + 8 000 = 53 000.
    expect(text).toContain('Yopilgan buyurtmalar: <b>2</b> ta');
    expect(text).toContain("Kirim: <b>53 000</b> so'm");
    // After the 23:00 count only the late bill: naqd 8 000, karta 0, naqd Chiqim 0, 1 bill.
    const after = text.slice(text.indexOf('Sanoqdan keyin'), text.indexOf('Kun yopildi'));
    expect(after).toContain('Sanoqdan keyin (23:00 dan 05:00 gacha)');
    expect(after).toContain("Kirim naqd: <b>8 000</b> so'm");
    expect(after).toContain("Kirim karta: <b>0</b> so'm");
    expect(after).toContain("Chiqim naqd: <b>0</b> so'm");
    expect(after).toContain('Yopilgan buyurtmalar: <b>1</b> ta');
    expect(text).toContain("Kutilgan: <b>191 000</b> so'm"); // the count's window is unchanged
  });

  it('[D21] a day with no bill and no money gets no report', async () => {
    expect(await run('2026-10-03T05:01')).toEqual([]);
    expect(env.svc.settings.get('daily_report_last_sent_date')).toBe('2026-10-02');
  });
  it('[issue 22] a close whose report Telegram REFUSES is not stamped, and the next scheduler run sends it once', async () => {
    setClock(at('2026-10-03T20:00'));
    await w.relogin();
    await sale(w, w.w1, [[w.items.osh, 1]], { payments: [{ method: 'CASH', amount: 45000 }] });
    const sentBefore = await env.prisma.auditLog.count({ where: { action: 'REPORT_SENT' } });
    const refuse = vi.spyOn(env.svc.telegram, 'sendMessage').mockResolvedValue('FAILED');
    setClock(at('2026-10-03T23:00'));
    // Ertalab kassada 91 000 (the last count's Ertaga qoladi) + 8 000 late bill of 01.10 + 45 000 = 144 000.
    const r = await closeDay({ counted: 144000, carryOver: 44000, expectedSeen: 144000 });
    refuse.mockRestore();
    const row = await env.prisma.dayClose.findUniqueOrThrow({ where: { day: '2026-10-03' } });
    expect({ status: r.status, report: r.body.report, reportSentAt: row.reportSentAt, sent: await env.prisma.auditLog.count({ where: { action: 'REPORT_SENT' } }) })
      .toEqual({ status: 201, report: 'FAILED', reportSentAt: null, sent: sentBefore });
    const first = await run('2026-10-04T05:01');
    const again = await run('2026-10-04T05:02');
    const stamped = await env.prisma.dayClose.findUniqueOrThrow({ where: { day: '2026-10-03' } });
    expect({ first: first.length, again: again.length, hasCount: first[0]?.includes("Kutilgan: <b>144 000</b> so'm"), stamped: !!stamped.reportSentAt })
      .toEqual({ first: 1, again: 0, hasCount: true, stamped: true });
    const rows = await env.prisma.auditLog.findMany({ where: { action: 'REPORT_SENT' }, orderBy: { createdAt: 'asc' } });
    expect(rows.length - sentBefore).toBe(1);
  });
  // K1: nobody counted on 04.10. At 05:00 on 05.10 the owner gets "Kun yopilmadi"; the 05:20 count is
  // 04.10's close, and its close report follows. A failed send of it is retried, never a second "Kun yopilmadi".
  it('[K1] a morning count of a forgotten night sends that day\'s close report after the "Kun yopilmadi"', async () => {
    setClock(at('2026-10-04T13:00'));
    await w.relogin();
    await sale(w, w.w1, [[w.items.somsa, 1]], { payments: [{ method: 'CASH', amount: 8000 }] });
    const unclosed = await run('2026-10-05T05:01');
    expect(unclosed).toHaveLength(1);
    expect(unclosed[0]!.startsWith('<b>Kun yopilmadi</b>')).toBe(true);

    // Ertalab kassada 44 000 + the 8 000 bill = 52 000. Telegram refuses the close report.
    setClock(at('2026-10-05T05:20'));
    await w.relogin();
    const refuse = vi.spyOn(env.svc.telegram, 'sendMessage').mockResolvedValue('FAILED');
    const r = await closeDay({ counted: 52000, carryOver: 52000, expectedSeen: 52000 });
    refuse.mockRestore();
    expect([r.status, r.body.close?.day, r.body.report]).toEqual([201, '2026-10-04', 'FAILED']);

    const retried = await run('2026-10-05T05:40');
    const again = await run('2026-10-05T05:41');
    expect({ retried: retried.length, again: again.length }).toEqual({ retried: 1, again: 0 });
    expect(retried[0]!.startsWith('<b>Kun yopilmadi</b>')).toBe(false);
    expect(retried[0]).toContain('Savdo kuni: 04.10 05:00 — 05.10 05:00');
    expect(retried[0]).toContain("Kutilgan: <b>52 000</b> so'm");
    const row = await env.prisma.dayClose.findUniqueOrThrow({ where: { day: '2026-10-04' } });
    expect(!!row.reportSentAt).toBe(true);
  });
  // K4: two corrections made on 05.10, one of whose messages Telegram refused. 05.10's close report
  // counts both and says one did not reach the owner; the refusal is in Amallar tarixi.
  it('[K4] the close report names the day\'s corrections and the one whose message did not arrive', async () => {
    setClock(at('2026-10-05T10:00'));
    await w.relogin();
    const correct = (reason: string) => w.admin.call('POST', '/api/expenses', {
      amount: 1000, reason, paymentMethod: 'CASH', occurredAt: at('2026-10-03T12:00').toISOString(), correction: true,
    });
    const refuse = vi.spyOn(env.svc.telegram, 'sendMessage').mockResolvedValue('FAILED');
    const a = await correct('Unutilgan non');
    refuse.mockRestore();
    const accept = vi.spyOn(env.svc.telegram, 'sendMessage').mockResolvedValue('SENT');
    const b = await correct('Unutilgan choy');
    accept.mockRestore();
    expect([a.status, b.status]).toEqual([201, 201]);
    const failed = await env.prisma.auditLog.findMany({ where: { action: 'REPORT_SEND_FAILED', entityType: 'CorrectionMessage' } });
    const first = await env.prisma.auditLog.findFirstOrThrow({ where: { action: 'DAY_CORRECTED' }, orderBy: { createdAt: 'asc' } });
    expect(failed.map((r) => [r.entityId, (r.metadata as any).reason])).toEqual([[first.id, 'telegram_failed']]);

    const spy = vi.spyOn(env.svc.telegram, 'sendMessage').mockResolvedValue('SENT');
    setClock(at('2026-10-05T23:00'));
    await w.relogin();
    const r = await closeDay({ counted: 52000, carryOver: 52000, expectedSeen: 52000 });
    const msgs = spy.mock.calls.map((c) => String(c[0]));
    spy.mockRestore();
    expect([r.status, r.body.close?.day, r.body.report]).toEqual([201, '2026-10-05', 'SENT']);
    expect(msgs).toHaveLength(1);
    expect(msgs[0]).toContain('Tuzatishlar: 2 ta\nShundan egasiga yetib bormagan: 1 ta');
  });
  // K5: the close report fails at the count and goes at 05:00 with a bill paid after the count. It is
  // the first report the owner gets, so it says it is late and what came after the count.
  it('[K5] a close report sent after its day ended says what came after the count', async () => {
    setClock(at('2026-10-06T20:00'));
    await w.relogin();
    await sale(w, w.w1, [[w.items.osh, 1]], { payments: [{ method: 'CASH', amount: 45000 }] });
    setClock(at('2026-10-06T23:00'));
    await w.relogin();
    const refuse = vi.spyOn(env.svc.telegram, 'sendMessage').mockResolvedValue('FAILED');
    // Ertalab kassada 52 000 + 45 000 = 97 000.
    const r = await closeDay({ counted: 97000, carryOver: 47000, expectedSeen: 97000 });
    refuse.mockRestore();
    expect([r.status, r.body.close?.day, r.body.report]).toEqual([201, '2026-10-06', 'FAILED']);
    setClock(at('2026-10-06T23:30'));
    await sale(w, w.w2, [[w.items.somsa, 1]], { payments: [{ method: 'CASH', amount: 8000 }] });

    const msgs = await run('2026-10-07T05:01');
    expect(msgs).toHaveLength(1);
    const text = msgs[0]!;
    expect(text.startsWith('<b>Kun yopilgan — hisobot kechikib yuborildi</b>')).toBe(true);
    expect(text).not.toContain("avvalgisi o'rniga");
    // The day (05:00-05:00): both bills, 45 000 + 8 000 = 53 000 naqd.
    expect(text).toContain('Yopilgan buyurtmalar: <b>2</b> ta');
    expect(text).toContain("Kirim: <b>53 000</b> so'm");
    const after = text.slice(text.indexOf('Sanoqdan keyin'), text.indexOf('Kun yopildi'));
    expect(after).toContain('Sanoqdan keyin (23:00 dan 05:00 gacha)');
    expect(after).toContain("Kirim naqd: <b>8 000</b> so'm");
    expect(after).toContain('Yopilgan buyurtmalar: <b>1</b> ta');
    expect(text).toContain("Kutilgan: <b>97 000</b> so'm"); // the count's window is unchanged
    const row = await env.prisma.dayClose.findUniqueOrThrow({ where: { day: '2026-10-06' } });
    expect(!!row.reportSentAt).toBe(true);
    expect(await run('2026-10-07T05:02')).toEqual([]);
  });
});
