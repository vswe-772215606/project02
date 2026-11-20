import { describe, expect, it } from 'vitest';

import { pickAutoUpdater } from './load-auto-updater';

describe('pickAutoUpdater', () => {
  it('uses the named export when Node exposes it', () => {
    const updater = { name: 'named' };
    expect(pickAutoUpdater({ autoUpdater: updater, default: { autoUpdater: { name: 'other' } } })).toBe(updater);
  });

  it('falls back to the CommonJS exports on default (the shape Node gives for electron-updater)', () => {
    const updater = { name: 'from-default' };
    const cjsExports = {};
    // electron-updater defines autoUpdater as a lazy getter, which is exactly
    // what hides it from Node's named-export scan.
    Object.defineProperty(cjsExports, 'autoUpdater', { enumerable: true, get: () => updater });
    expect(pickAutoUpdater({ default: cjsExports as { autoUpdater?: typeof updater } })).toBe(updater);
  });

  it('returns null when neither shape carries an updater', () => {
    expect(pickAutoUpdater({})).toBeNull();
    expect(pickAutoUpdater({ default: null })).toBeNull();
  });
});
