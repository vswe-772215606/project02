import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  backupFileName,
  backupDirFor,
  backupBeforeMigrating,
  BACKUP_KEEP,
  pruneBackups,
  selectBackupsToPrune,
  shouldBackup,
  tashkentStamp,
} from './db-backup';
import type { StartupLogger } from './startup-log';

function memLogger(): StartupLogger & { lines: string[] } {
  const lines: string[] = [];
  return { path: '', lines, info: (m) => void lines.push(`I ${m}`), error: (m) => void lines.push(`E ${m}`) };
}

describe('tashkentStamp / backupFileName', () => {
  it('uses UTC+5 and crosses the day boundary', () => {
    // 2026-11-28 20:30:15 UTC is already 2026-11-29 01:30:15 in Tashkent
    expect(tashkentStamp(new Date('2026-11-28T20:30:15Z'))).toBe('20261129-013015');
    expect(tashkentStamp(new Date('2026-11-28T18:59:59Z'))).toBe('20261128-235959');
    expect(tashkentStamp(new Date('2026-11-28T19:00:00Z'))).toBe('20261129-000000');
  });
  it('crosses the year boundary', () => {
    expect(tashkentStamp(new Date('2026-12-31T19:00:00Z'))).toBe('20270101-000000');
  });
  it('names the file with the version and stamp', () => {
    expect(backupFileName('0.2.0', new Date('2026-11-28T07:05:09Z'))).toBe(
      'master-before-0.2.0-20261128-120509.sqlite',
    );
  });
});

describe('shouldBackup', () => {
  it('backs up when the file exists, has applied migrations and some are pending', () => {
    expect(shouldBackup({ dbExists: true, appliedCount: 3, pendingCount: 1 })).toEqual({ backup: true });
  });
  it('skips a fresh install', () => {
    expect(shouldBackup({ dbExists: false, appliedCount: 0, pendingCount: 5 })).toEqual({
      backup: false,
      reason: expect.stringContaining('does not exist'),
    });
  });
  it('skips a file with no applied migrations', () => {
    expect(shouldBackup({ dbExists: true, appliedCount: 0, pendingCount: 5 }).backup).toBe(false);
  });
  it('skips an ordinary start with nothing pending', () => {
    expect(shouldBackup({ dbExists: true, appliedCount: 5, pendingCount: 0 }).backup).toBe(false);
  });
});

describe('selectBackupsToPrune', () => {
  const name = (v: string, s: string) => `master-before-${v}-${s}.sqlite`;
  it('keeps the 5 newest by timestamp, whatever the version', () => {
    const files = [
      name('0.2.0', '20261128-120000'),
      name('0.10.0', '20261201-120000'),
      name('0.1.5', '20261101-120000'),
      name('0.2.0', '20261129-120000'),
      name('0.2.1', '20261130-120000'),
      name('0.2.1', '20261202-120000'),
      name('0.1.4', '20261001-120000'),
    ];
    expect(selectBackupsToPrune(files, BACKUP_KEEP)).toEqual([
      name('0.1.4', '20261001-120000'),
      name('0.1.5', '20261101-120000'),
    ]);
  });
  it('prunes nothing with 5 or fewer', () => {
    expect(selectBackupsToPrune([name('0.2.0', '20261128-120000')], 5)).toEqual([]);
  });
  it('leaves unrelated files and side files alone', () => {
    const files = [
      'master.sqlite',
      'notes.txt',
      'master-before-0.2.0-20261128-120000.sqlite-wal',
      'master-before-x-20261128.sqlite',
      ...Array.from({ length: 6 }, (_, i) => name('0.2.0', `2026112${i}-120000`)),
    ];
    expect(selectBackupsToPrune(files, 5)).toEqual([name('0.2.0', '20261120-120000')]);
  });
});

describe('backupBeforeMigrating / pruneBackups (real files)', () => {
  let dir: string;
  let dbPath: string;
  const now = new Date('2026-11-28T07:05:09Z');
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'dbbackup-'));
    dbPath = join(dir, 'master.sqlite');
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it('writes a byte-identical copy under backups/ and logs path and size', () => {
    const bytes = Buffer.from(Array.from({ length: 5000 }, (_, i) => i % 251));
    writeFileSync(dbPath, bytes);
    const log = memLogger();
    const out = backupBeforeMigrating({ dbPath, appVersion: '0.2.0', now, appliedCount: 1, pendingCount: 1, logger: log });
    expect(out).toBe(join(dir, 'backups', 'master-before-0.2.0-20261128-120509.sqlite'));
    expect(readFileSync(out!).equals(bytes)).toBe(true);
    expect(readFileSync(dbPath).equals(bytes)).toBe(true);
    expect(log.lines.join('\n')).toContain(out!);
    expect(log.lines.join('\n')).toContain('5000');
  });

  it('copies side files with the same prefix', () => {
    writeFileSync(dbPath, 'main');
    writeFileSync(dbPath + '-wal', 'wal!');
    writeFileSync(dbPath + '-shm', 'shm');
    const out = backupBeforeMigrating({ dbPath, appVersion: '0.2.0', now, appliedCount: 1, pendingCount: 1, logger: memLogger() })!;
    expect(readFileSync(out + '-wal', 'utf8')).toBe('wal!');
    expect(readFileSync(out + '-shm', 'utf8')).toBe('shm');
    expect(existsSync(out + '-journal')).toBe(false);
  });

  it('a failing copy throws an Uzbek error and leaves the source byte-identical', () => {
    const bytes = Buffer.from('precious till data');
    writeFileSync(dbPath, bytes);
    const failing = () => {
      throw new Error('disk full');
    };
    expect(() =>
      backupBeforeMigrating({ dbPath, appVersion: '0.2.0', now, appliedCount: 1, pendingCount: 1, logger: memLogger(), copy: failing }),
    ).toThrow(/zaxira nusxa.*o'zgartirilmadi/i);
    expect(readFileSync(dbPath).equals(bytes)).toBe(true);
    expect(existsSync(backupDirFor(dbPath)) ? readdirSync(backupDirFor(dbPath)) : []).toEqual([]);
  });

  it('a copy of the wrong size fails the verification', () => {
    writeFileSync(dbPath, 'twelve bytes');
    const truncating = (_from: string, to: string) => writeFileSync(to, 'short');
    expect(() =>
      backupBeforeMigrating({ dbPath, appVersion: '0.2.0', now, appliedCount: 1, pendingCount: 1, logger: memLogger(), copy: truncating }),
    ).toThrow(/zaxira nusxa/i);
    expect(readFileSync(dbPath, 'utf8')).toBe('twelve bytes');
    expect(readdirSync(backupDirFor(dbPath))).toEqual([]);
  });

  it('prunes to the 5 newest with their side files, leaving other files', () => {
    const bdir = backupDirFor(dbPath);
    mkdirSync(bdir, { recursive: true });
    for (let d = 1; d <= 7; d++) {
      const n = `master-before-0.2.0-2026112${d}-120000.sqlite`;
      writeFileSync(join(bdir, n), 'x');
      writeFileSync(join(bdir, n + '-wal'), 'x');
    }
    writeFileSync(join(bdir, 'keep-me.txt'), 'x');
    const log = memLogger();
    pruneBackups(bdir, BACKUP_KEEP, log);
    expect(readdirSync(bdir).sort()).toEqual(
      [
        'keep-me.txt',
        ...[3, 4, 5, 6, 7].flatMap((d) => [
          `master-before-0.2.0-2026112${d}-120000.sqlite`,
          `master-before-0.2.0-2026112${d}-120000.sqlite-wal`,
        ]),
      ].sort(),
    );
  });

  it('pruning a missing folder is logged, not thrown', () => {
    const log = memLogger();
    expect(() => pruneBackups(join(dir, 'nope'), 5, log)).not.toThrow();
  });

  it('returns null and creates nothing when no backup is needed', () => {
    const log = memLogger();
    expect(backupBeforeMigrating({ dbPath, appVersion: '0.2.0', now, logger: log, appliedCount: 0, pendingCount: 2 })).toBeNull();
    expect(existsSync(join(dir, 'backups'))).toBe(false);
  });
});
