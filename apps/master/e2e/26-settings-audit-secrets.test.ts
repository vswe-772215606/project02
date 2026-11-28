/* eslint-disable @typescript-eslint/no-explicit-any */
// The owner-only settings (the Telegram bot token, the owner's chat id, ...) are hidden from ADMIN
// in Sozlamalar; the action history must not hand them over either (final review, U4).
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { at, boot, buildWorld, setClock, type Env, type World } from './harness';

let env: Env;
let w: World;
const TOKEN = '7012345678:AAH-owner-secret-token';
const OLD_TOKEN = '6000000000:AAH-old-row-secret';
const CHAT = '987654321';

beforeAll(async () => {
  process.env.TZ = 'UTC';
  setClock(at('2026-11-02T10:00'));
  env = await boot('settings-audit-secrets');
  w = await buildWorld(env.base);
  // Saving the token restarts the bot; nothing here may reach Telegram.
  vi.spyOn(env.svc.telegram, 'restart').mockImplementation(() => {});
  // A row written by the old version, holding the raw value.
  const owner = await env.prisma.user.findFirstOrThrow({ where: { username: 'owner' } });
  await env.prisma.auditLog.create({
    data: {
      userId: owner.id, action: 'SETTINGS_CHANGED', entityType: 'Setting', entityId: 'telegram_bot_token',
      metadata: { key: 'telegram_bot_token', value: OLD_TOKEN },
    },
  });
  for (const [key, value] of [['telegram_bot_token', TOKEN], ['owner_telegram_chat_id', CHAT], ['store_heading', 'Chayxana Bahor']]) {
    const r = await w.owner.call('PATCH', '/api/settings', { key, value });
    expect(r.status, key).toBe(200);
  }
});
afterAll(async () => {
  vi.restoreAllMocks();
  await env.close();
});

const settingsRows = async (who: 'owner' | 'admin') => {
  const r = await w[who].call('GET', '/api/audit?action=SETTINGS_CHANGED&pageSize=100');
  expect(r.status).toBe(200);
  return r;
};

describe('owner-only settings in the action history', () => {
  it('a new audit row stores *** for an owner-only value, the value for any other', async () => {
    const rows = await env.prisma.auditLog.findMany({ where: { action: 'SETTINGS_CHANGED' }, orderBy: { createdAt: 'asc' } });
    const byKey = (k: string) => rows.filter((r: any) => r.metadata?.key === k).map((r: any) => r.metadata.value);
    expect(byKey('telegram_bot_token')).toEqual([OLD_TOKEN, '***']); // the old row is not rewritten
    expect(byKey('owner_telegram_chat_id')).toEqual(['***']);
    expect(byKey('store_heading')).toEqual(['Chayxana Bahor']);
  });

  it('ADMIN lists the history: no token or chat id anywhere in the response, old rows included', async () => {
    const r = await settingsRows('admin');
    const text = JSON.stringify(r.body);
    expect(text).not.toContain('owner-secret');
    expect(text).not.toContain('old-row-secret');
    expect(text).not.toContain(CHAT);
    // ADMIN still sees that the keys changed, and the ordinary setting's value.
    const meta = r.body.items.map((i: any) => i.metadata);
    expect(meta).toEqual(expect.arrayContaining([
      { key: 'telegram_bot_token', value: '***' },
      { key: 'owner_telegram_chat_id', value: '***' },
      { key: 'store_heading', value: 'Chayxana Bahor' },
    ]));
    expect(meta.filter((m: any) => m.key === 'telegram_bot_token')).toHaveLength(2);
  });

  it('ADMIN searching every action (no filter) gets no secret either', async () => {
    const r = await w.admin.call('GET', '/api/audit?pageSize=500');
    expect(r.status).toBe(200);
    const text = JSON.stringify(r.body);
    expect(text).not.toContain('secret');
    expect(text).not.toContain(CHAT);
  });

  it('OWNER sees that the token changed, not the new value; an old row reads as stored', async () => {
    const r = await settingsRows('owner');
    const tokens = r.body.items.filter((i: any) => i.metadata?.key === 'telegram_bot_token').map((i: any) => i.metadata.value);
    expect(tokens.sort()).toEqual(['***', OLD_TOKEN].sort());
    expect(JSON.stringify(r.body)).not.toContain('owner-secret');
  });

  it('ADMIN still cannot read the settings themselves', async () => {
    const s = await w.admin.get('/api/settings');
    expect(s.telegram_bot_token).toBeUndefined();
    expect(s.owner_telegram_chat_id).toBeUndefined();
  });
});
