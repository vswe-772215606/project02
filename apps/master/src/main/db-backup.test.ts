import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  backupFileName,
  backupDirFor,
  backupBeforeMigrating,
  BackupFailedError,
  migrateWithBackup,
  BACKUP_KEEP,
  pruneBackups,
  selectBackupsToPrune,
  shouldBackup,
  tashkentStamp,
} from './db-backup';
import { UpgradeFailedError } from './db-upgrade';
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

  it('copies a rollback journal too (U2: the backup before a recovery holds the unfinished write)', () => {
    writeFileSync(dbPath, 'main');
    writeFileSync(dbPath + '-journal', 'hot journal pages');
    const out = backupBeforeMigrating({ dbPath, appVersion: '0.2.0', now, appliedCount: 1, pendingCount: 1, logger: memLogger() })!;
    expect(readFileSync(out, 'utf8')).toBe('main');
    expect(readFileSync(out + '-journal', 'utf8')).toBe('hot journal pages');
    expect(readFileSync(dbPath + '-journal', 'utf8')).toBe('hot journal pages');
  });

  it('force: backs up even with nothing pending (an unfinished write is recovered on every start)', () => {
    writeFileSync(dbPath, 'main');
    writeFileSync(dbPath + '-journal', 'hot');
    const out = backupBeforeMigrating({
      dbPath, appVersion: '0.2.0', now, appliedCount: 26, pendingCount: 0, force: true, logger: memLogger(),
    });
    expect(out).not.toBeNull();
    expect(readFileSync(out! + '-journal', 'utf8')).toBe('hot');
  });

  it('force on a missing database backs up nothing', () => {
    expect(
      backupBeforeMigrating({ dbPath, appVersion: '0.2.0', now, appliedCount: 0, pendingCount: 0, force: true, logger: memLogger() }),
    ).toBeNull();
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

describe('hardening: never overwrite or lose a backup', () => {
  let dir: string;
  let dbPath: string;
  let bdir: string;
  const now = new Date('2026-11-28T07:05:09Z');
  const base = 'master-before-0.2.0-20261128-120509.sqlite';
  const run = (extra: Partial<Parameters<typeof backupBeforeMigrating>[0]> = {}) =>
    backupBeforeMigrating({ dbPath, appVersion: '0.2.0', now, appliedCount: 1, pendingCount: 1, logger: memLogger(), ...extra });
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'dbbackup-h-'));
    dbPath = join(dir, 'master.sqlite');
    bdir = join(dir, 'backups');
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it('a taken name is never overwritten: the next free name -2, -3 is used', () => {
    mkdirSync(bdir, { recursive: true });
    writeFileSync(join(bdir, base), 'OLD-1');
    writeFileSync(dbPath, 'current-A');
    const out2 = run()!;
    expect(out2).toBe(join(bdir, base.replace('.sqlite', '-2.sqlite')));
    writeFileSync(dbPath, 'current-B');
    const out3 = run()!;
    expect(out3).toBe(join(bdir, base.replace('.sqlite', '-3.sqlite')));
    expect(readFileSync(join(bdir, base), 'utf8')).toBe('OLD-1');
    expect(readFileSync(out2, 'utf8')).toBe('current-A');
    expect(readFileSync(out3, 'utf8')).toBe('current-B');
  });

  it('side files follow the suffixed name', () => {
    mkdirSync(bdir, { recursive: true });
    writeFileSync(join(bdir, base), 'OLD');
    writeFileSync(dbPath, 'main');
    writeFileSync(dbPath + '-wal', 'wal!');
    const out = run()!;
    expect(out.endsWith('-2.sqlite')).toBe(true);
    expect(readFileSync(out + '-wal', 'utf8')).toBe('wal!');
  });

  it('a failed copy does not delete an earlier backup with the same name', () => {
    mkdirSync(bdir, { recursive: true });
    writeFileSync(join(bdir, base), 'OLD-GOOD');
    writeFileSync(join(bdir, base + '-wal'), 'OLD-WAL');
    writeFileSync(dbPath, 'current');
    expect(() =>
      run({
        copy: () => {
          throw new Error('disk full');
        },
      }),
    ).toThrow(/zaxira nusxa/i);
    expect(readFileSync(join(bdir, base), 'utf8')).toBe('OLD-GOOD');
    expect(readFileSync(join(bdir, base + '-wal'), 'utf8')).toBe('OLD-WAL');
    expect(readdirSync(bdir).sort()).toEqual([base, base + '-wal'].sort());
  });

  it('the prune accepts the -N suffix in backup names', () => {
    const n = (s: string) => `master-before-0.2.0-${s}.sqlite`;
    const files = [
      n('20261120-120000'), n('20261121-120000'), n('20261122-120000'), n('20261123-120000'),
      n('20261124-120000'), n('20261124-120000-2'), n('20261124-120000-3'),
    ];
    expect(selectBackupsToPrune(files, 5)).toEqual([n('20261120-120000'), n('20261121-120000')]);
  });
});

describe('hardening: the prune keeps the backup just made', () => {
  const n = (s: string) => `master-before-0.2.0-${s}.sqlite`;
  it('keeps it plus the 4 newest others even when its stamp is the oldest', () => {
    const files = ['20261101', '20261102', '20261103', '20261104', '20261105', '20261106', '20261107'].map((d) =>
      n(`${d}-120000`),
    );
    const fresh = files[0]!; // a reset clock stamped the new backup oldest
    const pruned = selectBackupsToPrune(files, 5, fresh);
    expect(pruned).toEqual([n('20261102-120000'), n('20261103-120000')]);
    expect(pruned).not.toContain(fresh);
  });
  it('pruneBackups on real files never removes the protected one', () => {
    const dir = mkdtempSync(join(tmpdir(), 'dbbackup-p-'));
    try {
      for (let d = 1; d <= 7; d++) writeFileSync(join(dir, n(`2026110${d}-120000`)), 'x');
      pruneBackups(dir, 5, memLogger(), join(dir, n('20261101-120000')));
      expect(readdirSync(dir).sort()).toEqual(
        [1, 4, 5, 6, 7].map((d) => n(`2026110${d}-120000`)).sort(),
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('hardening: a partial copy is never a backup', () => {
  let dir: string;
  let dbPath: string;
  let bdir: string;
  const now = new Date('2026-11-28T07:05:09Z');
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'dbbackup-q-'));
    dbPath = join(dir, 'master.sqlite');
    bdir = join(dir, 'backups');
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it('copies to a .partial name the backup pattern does not match, then renames', () => {
    writeFileSync(dbPath, 'data');
    const targets: string[] = [];
    const finalName = join(bdir, 'master-before-0.2.0-20261128-120509.sqlite');
    const out = backupBeforeMigrating({
      dbPath, appVersion: '0.2.0', now, appliedCount: 1, pendingCount: 1, logger: memLogger(),
      copy: (from, to) => {
        targets.push(to);
        expect(existsSync(finalName)).toBe(false);
        writeFileSync(to, readFileSync(from));
      },
    });
    expect(targets).toEqual([finalName + '.partial']);
    expect(out).toBe(finalName);
    expect(readdirSync(bdir)).toEqual([basenameOf(finalName)]);
  });

  it('a copy that dies halfway leaves neither a final backup nor a .partial', () => {
    writeFileSync(dbPath, 'twelve bytes');
    expect(() =>
      backupBeforeMigrating({
        dbPath, appVersion: '0.2.0', now, appliedCount: 1, pendingCount: 1, logger: memLogger(),
        copy: (_f, to) => {
          writeFileSync(to, 'tw');
          throw new Error('power cut');
        },
      }),
    ).toThrow(/zaxira nusxa/i);
    expect(readdirSync(bdir)).toEqual([]);
  });

  it('a leftover .partial is ignored by the select and removed by the next prune', () => {
    const n = (s: string) => `master-before-0.2.0-${s}.sqlite`;
    const partial = n('20261128-120509') + '.partial';
    const files = [partial, ...[1, 2, 3, 4, 5].map((d) => n(`2026112${d}-120000`))];
    expect(selectBackupsToPrune(files, 5)).toEqual([]);
    mkdirSync(bdir, { recursive: true });
    for (const f of files) writeFileSync(join(bdir, f), 'x');
    pruneBackups(bdir, 5, memLogger());
    expect(existsSync(join(bdir, partial))).toBe(false);
    expect(readdirSync(bdir)).toHaveLength(5);
  });

  it('a stale .partial with the chosen name does not block the backup', () => {
    mkdirSync(bdir, { recursive: true });
    writeFileSync(join(bdir, 'master-before-0.2.0-20261128-120509.sqlite.partial'), 'junk');
    writeFileSync(dbPath, 'data');
    const out = backupBeforeMigrating({ dbPath, appVersion: '0.2.0', now, appliedCount: 1, pendingCount: 1, logger: memLogger() })!;
    expect(readFileSync(out, 'utf8')).toBe('data');
  });
});

function basenameOf(p: string): string {
  return p.split(/[\\/]/).pop()!;
}

describe('hardening: a crash loop does not pile up copies', () => {
  let dir: string;
  let dbPath: string;
  let bdir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'dbbackup-r-'));
    dbPath = join(dir, 'master.sqlite');
    bdir = join(dir, 'backups');
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));
  const at = (iso: string, logger = memLogger()) =>
    backupBeforeMigrating({ dbPath, appVersion: '0.2.0', now: new Date(iso), appliedCount: 1, pendingCount: 2, logger });

  it('an unchanged source reuses the existing backup and says so', () => {
    writeFileSync(dbPath, 'same bytes');
    writeFileSync(dbPath + '-wal', 'wal');
    const first = at('2026-11-28T07:00:00Z')!;
    const log = memLogger();
    const second = at('2026-11-28T07:00:09Z', log)!;
    expect(second).toBe(first);
    expect(readdirSync(bdir).sort()).toEqual([basenameOf(first), basenameOf(first) + '-wal'].sort());
    expect(log.lines.join('\n')).toMatch(/reus/i);
  });

  it('a changed source (even with the same size) makes a new backup', () => {
    writeFileSync(dbPath, 'AAAA');
    const first = at('2026-11-28T07:00:00Z')!;
    writeFileSync(dbPath, 'BBBB');
    const second = at('2026-11-28T07:00:09Z')!;
    expect(second).not.toBe(first);
    expect(readFileSync(first, 'utf8')).toBe('AAAA');
    expect(readFileSync(second, 'utf8')).toBe('BBBB');
    expect(readdirSync(bdir)).toHaveLength(2);
  });

  it('a changed side file makes a new backup', () => {
    writeFileSync(dbPath, 'AAAA');
    writeFileSync(dbPath + '-wal', 'w1');
    const first = at('2026-11-28T07:00:00Z')!;
    writeFileSync(dbPath + '-wal', 'w2');
    expect(at('2026-11-28T07:00:09Z')).not.toBe(first);
  });
});

describe('migrateWithBackup (the wiring)', () => {
  const UZ = /zaxira nusxa.*o'zgartirilmadi/i;
  it('backup failure: migrate and prune are never called, Uzbek error', () => {
    const calls: string[] = [];
    const log = memLogger();
    expect(() =>
      migrateWithBackup({
        backup: () => {
          calls.push('backup');
          throw new Error('disk full');
        },
        migrate: () => {
          calls.push('migrate');
          return true;
        },
        prune: () => void calls.push('prune'),
        logger: log,
      }),
    ).toThrow(UZ);
    expect(calls).toEqual(['backup']);
  });

  it('migrate failure: the prune is not called and the error propagates', () => {
    const calls: string[] = [];
    expect(() =>
      migrateWithBackup({
        backup: () => (calls.push('backup'), '/b/x.sqlite'),
        migrate: () => {
          calls.push('migrate');
          throw new Error('syntax error');
        },
        prune: () => void calls.push('prune'),
        logger: memLogger(),
      }),
    ).toThrow('syntax error');
    expect(calls).toEqual(['backup', 'migrate']);
  });

  it('success: backup, then migrate, then prune with the backup path', () => {
    const calls: string[] = [];
    migrateWithBackup({
      backup: () => (calls.push('backup'), '/b/x.sqlite'),
      migrate: () => (calls.push('migrate'), true),
      prune: (p) => void calls.push(`prune:${p}`),
      logger: memLogger(),
    });
    expect(calls).toEqual(['backup', 'migrate', 'prune:/b/x.sqlite']);
  });

  it('no backup needed: migrates, no prune', () => {
    const calls: string[] = [];
    migrateWithBackup({
      backup: () => null,
      migrate: () => (calls.push('migrate'), true),
      prune: () => void calls.push('prune'),
      logger: memLogger(),
    });
    expect(calls).toEqual(['migrate']);
  });

  it('a prune that throws is logged, not thrown', () => {
    const log = memLogger();
    expect(() =>
      migrateWithBackup({
        backup: () => '/b/x.sqlite',
        migrate: () => true,
        prune: () => {
          throw new Error('locked');
        },
        logger: log,
      }),
    ).not.toThrow();
    expect(log.lines.join('\n')).toContain('locked');
  });
});

describe('U5: what a failure carries for the dialog', () => {
  it('a migrate failure becomes kind "migrate" with the backup path and the cause', () => {
    let caught: unknown;
    try {
      migrateWithBackup({
        backup: () => '/b/x.sqlite',
        migrate: () => {
          throw new Error('near "ALTR": syntax error');
        },
        prune: () => {},
        logger: memLogger(),
      });
    } catch (e) {
      caught = e;
    }
    expect(caught).toBeInstanceOf(UpgradeFailedError);
    expect((caught as UpgradeFailedError).kind).toBe('migrate');
    expect((caught as UpgradeFailedError).backupPath).toBe('/b/x.sqlite');
    expect((caught as UpgradeFailedError).detail).toBe('near "ALTR": syntax error');
  });

  it('a replace failure keeps its kind and gains the backup path', () => {
    let caught: unknown;
    try {
      migrateWithBackup({
        backup: () => '/b/x.sqlite',
        migrate: () => {
          throw new UpgradeFailedError('replace', 'EPERM');
        },
        prune: () => {},
        logger: memLogger(),
      });
    } catch (e) {
      caught = e;
    }
    expect((caught as UpgradeFailedError).kind).toBe('replace');
    expect((caught as UpgradeFailedError).backupPath).toBe('/b/x.sqlite');
  });

  it('a backup that fails on a full disk knows the space needed: the copy plus the migrated file', () => {
    const dir = mkdtempSync(join(tmpdir(), 'dbbackup-full-'));
    try {
      const dbPath = join(dir, 'master.sqlite');
      writeFileSync(dbPath, Buffer.alloc(3000));
      writeFileSync(dbPath + '-journal', Buffer.alloc(500));
      let caught: unknown;
      try {
        backupBeforeMigrating({
          dbPath, appVersion: '0.2.0', now: new Date('2026-11-28T07:05:09Z'), appliedCount: 1, pendingCount: 1, logger: memLogger(),
          copy: () => {
            throw Object.assign(new Error('ENOSPC: no space left on device, copyfile'), { code: 'ENOSPC' });
          },
        });
      } catch (e) {
        caught = e;
      }
      expect(caught).toBeInstanceOf(BackupFailedError);
      expect((caught as BackupFailedError).kind).toBe('backup');
      expect((caught as BackupFailedError).neededBytes).toBe(3000 + 500 + 3000);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
