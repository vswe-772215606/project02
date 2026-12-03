import { describe, expect, it } from 'vitest';
import { REDACTED, redactSecrets } from './log-redact';

// Shaped like a bot token, and not one.
const TOKEN = '1234567890:AAH-abcdefghijklmnopqrstuvwxyz_012345';

describe('log redaction', () => {
  it('cuts the bot token out of a Bot API URL, keeping the rest of the line', () => {
    expect(redactSecrets(`request to https://api.telegram.org/bot${TOKEN}/sendMessage failed, reason: ETIMEDOUT`))
      .toBe(`request to https://api.telegram.org/bot${REDACTED}/sendMessage failed, reason: ETIMEDOUT`);
  });

  it('cuts every token on a line and a bare one as well', () => {
    const out = redactSecrets(`token=${TOKEN} again bot${TOKEN}/getMe`);
    expect([out.includes(TOKEN), out.split(REDACTED).length - 1]).toEqual([false, 2]);
  });

  it('cuts a session token after Bearer', () => {
    expect(redactSecrets('authorization: Bearer 0f3c9a7b5d1e4f6a8b2c0d9e7f5a3b1c'))
      .toBe(`authorization: Bearer ${REDACTED}`);
  });

  it('leaves ordinary lines alone: times, paths, addresses, database URLs, amounts', () => {
    const lines = [
      '2026-12-02T10:15:42.123Z [INFO] startServer listen on 192.168.1.50:4000',
      'DATABASE_URL=file:C:/Users/pos/AppData/Roaming/@chayxana/master/data/master.sqlite?connection_limit=1',
      'C:\\Program Files\\Chayxana Master\\resources\\bin\\receipt.exe exited 0',
      'order=cmb1x2y3z0001abcdefghijklmnopqrstu total=1250000 at 23:59:59',
      'chat 123456789: yuborildi',
      'Bearer token rad etildi',
    ];
    expect(lines.map(redactSecrets)).toEqual(lines);
  });

  it('returns the empty string for the empty string', () => {
    expect(redactSecrets('')).toBe('');
  });
});
