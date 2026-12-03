import { mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createFileLogger, rotateIfLarge } from './startup-log';

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'chayxana-log-'));
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe('file logger', () => {
  it('writes the line without the bot token that was in it', () => {
    const token = '1234567890:AAH-abcdefghijklmnopqrstuvwxyz_012345';
    const logger = createFileLogger(dir, 'a.log');
    logger.error(`fetch https://api.telegram.org/bot${token}/sendMessage failed`);
    const text = readFileSync(logger.path, 'utf8');
    expect([text.includes(token), text.includes('/sendMessage failed'), text.includes('[ERROR]')]).toEqual([false, true, true]);
  });

  it('leaves a small log where it is', () => {
    const path = join(dir, 'small.log');
    writeFileSync(path, 'x'.repeat(100));
    expect([rotateIfLarge(path, 1000), existsSync(`${path}.1`)]).toEqual([false, false]);
  });

  it('sets a full log aside as .1 and starts a new one; the older .1 is replaced', () => {
    const path = join(dir, 'big.log');
    writeFileSync(`${path}.1`, 'oldest');
    writeFileSync(path, 'y'.repeat(2000));
    expect(rotateIfLarge(path, 1000)).toBe(true);
    expect([readFileSync(`${path}.1`, 'utf8').length, existsSync(path)]).toEqual([2000, false]);
  });

  it('rotates on the write that follows a full log, and keeps logging', () => {
    // the size is read from disk the first time a log is written to
    const again = createFileLogger(dir, 'd.log');
    writeFileSync(again.path, 'z'.repeat(6 * 1024 * 1024));
    again.info('after');
    expect(readFileSync(again.path, 'utf8')).toMatch(/\[INFO\] after\n$/);
    expect(readFileSync(again.path, 'utf8').length).toBeLessThan(200);
    expect(readFileSync(`${again.path}.1`, 'utf8').length).toBe(6 * 1024 * 1024);
  });

  it('a missing file is not an error', () => {
    expect(rotateIfLarge(join(dir, 'none.log'), 10)).toBe(false);
  });
});
