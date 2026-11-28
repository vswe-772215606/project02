import { describe, expect, it } from 'vitest';
import { auditValueFor, isOwnerOnlySetting, OWNER_ONLY_SETTING_KEYS, redactAuditRow } from './owner-only-settings';

const row = (metadata: unknown, action = 'SETTINGS_CHANGED') => ({ id: 'a1', action, entityType: 'Setting', entityId: 'k', metadata });

describe('OWNER_ONLY_SETTING_KEYS', () => {
  it('holds the Telegram secrets and the owner-only alert settings', () => {
    expect(OWNER_ONLY_SETTING_KEYS).toEqual(expect.arrayContaining(['telegram_bot_token', 'owner_telegram_chat_id']));
    expect(isOwnerOnlySetting('telegram_bot_token')).toBe(true);
    expect(isOwnerOnlySetting('store_heading')).toBe(false);
  });
});

describe('auditValueFor', () => {
  it('stores *** for an owner-only key and the value for any other', () => {
    expect(auditValueFor('telegram_bot_token', '123456:SECRET')).toBe('***');
    expect(auditValueFor('store_heading', 'Chayxana')).toBe('Chayxana');
  });
});

describe('redactAuditRow', () => {
  const token = '7012345678:AAH-secret-token';
  it('hides value / before / after of an owner-only setting from ADMIN, keeping the key', () => {
    const out = redactAuditRow(row({ key: 'telegram_bot_token', value: token, before: 'old', after: token }), 'ADMIN');
    expect(out.metadata).toEqual({ key: 'telegram_bot_token', value: '***', before: '***', after: '***' });
    expect(JSON.stringify(out)).not.toContain('secret');
  });
  it('leaves the row as stored for OWNER', () => {
    const r = row({ key: 'owner_telegram_chat_id', value: '99887766' });
    expect(redactAuditRow(r, 'OWNER')).toBe(r);
  });
  it('leaves other settings and other actions alone', () => {
    const plain = row({ key: 'store_heading', value: 'Chayxana' });
    expect(redactAuditRow(plain, 'ADMIN')).toBe(plain);
    const other = row({ key: 'telegram_bot_token', value: token }, 'USER_CREATED');
    expect(redactAuditRow(other, 'ADMIN')).toBe(other);
  });
  it('copes with metadata that is not an object', () => {
    for (const m of [null, 'x', 3, ['telegram_bot_token']]) {
      const r = row(m);
      expect(redactAuditRow(r, 'ADMIN')).toBe(r);
    }
  });
  it('does not modify the row it was given', () => {
    const r = row({ key: 'telegram_bot_token', value: token });
    redactAuditRow(r, 'ADMIN');
    expect((r.metadata as { value: string }).value).toBe(token);
  });
});
