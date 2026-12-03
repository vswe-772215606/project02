import { describe, expect, it } from 'vitest';
import { shouldRegisterAutostart } from './autostart';

const till = { packaged: true, platform: 'win32', variant: 'production', alreadyRegistered: false };

describe('starting with Windows', () => {
  it('registers the real till once', () => {
    expect(shouldRegisterAutostart(till)).toBe(true);
    expect(shouldRegisterAutostart({ ...till, alreadyRegistered: true })).toBe(false);
  });

  it('never registers a trial installed beside the till', () => {
    expect(shouldRegisterAutostart({ ...till, variant: 'next' })).toBe(false);
  });

  it('never registers a development run or another system', () => {
    expect(shouldRegisterAutostart({ ...till, packaged: false })).toBe(false);
    expect(shouldRegisterAutostart({ ...till, platform: 'linux' })).toBe(false);
  });
});
