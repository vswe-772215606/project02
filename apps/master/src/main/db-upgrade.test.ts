import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { existsSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import initSqlJs, { type SqlJsStatic } from 'sql.js';
import {
  isColdJournal,
  migratingPathFor,
  removeStaleMigratingFile,
  replaceDatabaseAtomically,
  sideFileSizes,
  startupFailureDialog,
  unfinishedWriteDecision,
  UpgradeFailedError,
  verifyMigratedFile,
} from './db-upgrade';
import { BackupFailedError } from './db-backup';
import type { StartupLogger } from './startup-log';

function memLogger(): StartupLogger & { lines: string[] } {
  const lines: string[] = [];
  return { path: '', lines, info: (m) => void lines.push(`I ${m}`), error: (m) => void lines.push(`E ${m}`) };
}

const localRequire = createRequire(__filename);
let SQL: SqlJsStatic;
let dir: string;
let dbPath: string;

/** A real SQLite file holding `_app_migrations` with the given ids and one money row. */
function sqliteBytes(ids: string[], extra = ''): Uint8Array {
  const db = new SQL.Database();
  db.run('CREATE TABLE _app_migrations (id TEXT PRIMARY KEY, checksum TEXT NOT NULL)');
  for (const id of ids) db.run('INSERT INTO _app_migrations (id, checksum) VALUES (?, ?)', [id, 'x']);
  db.run('CREATE TABLE "Payment" (id TEXT PRIMARY KEY, amount DECIMAL NOT NULL)');
  db.run(`INSERT INTO "Payment" VALUES ('p1', 55000)${extra}`);
  const bytes = db.export();
  db.close();
  return bytes;
}

beforeEach(async () => {
  SQL ??= await initSqlJs({ locateFile: (f: string) => join(dirname(localRequire.resolve('sql.js')), f) });
  dir = mkdtempSync(join(tmpdir(), 'db-upgrade-'));
  dbPath = join(dir, 'master.sqlite');
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe('replaceDatabaseAtomically (U1)', () => {
  it('success: the new bytes replace the file, no temp file is left, and the rename is the last step', () => {
    const old = sqliteBytes(['m1']);
    writeFileSync(dbPath, old);
    const next = sqliteBytes(['m1', 'm2']);
    const steps: string[] = [];
    replaceDatabaseAtomically({
      dbPath,
      data: next,
      verify: (p) => {
        steps.push('verify');
        expect(p).toBe(migratingPathFor(dbPath));
        // the original is still untouched while the temp file is verified
        expect(Buffer.compare(readFileSync(dbPath), Buffer.from(old))).toBe(0);
      },
      logger: memLogger(),
    });
    expect(steps).toEqual(['verify']);
    expect(Buffer.compare(readFileSync(dbPath), Buffer.from(next))).toBe(0);
    expect(readdirSync(dir)).toEqual(['master.sqlite']);
  });

  it('works when there is no database yet (fresh install)', () => {
    const next = sqliteBytes([]);
    replaceDatabaseAtomically({ dbPath, data: next, verify: () => {}, logger: memLogger() });
    expect(Buffer.compare(readFileSync(dbPath), Buffer.from(next))).toBe(0);
  });

  it('a write error (disk full) leaves the original byte-identical and removes the temp file', () => {
    const old = sqliteBytes(['m1']);
    writeFileSync(dbPath, old);
    const err = Object.assign(new Error('ENOSPC: no space left on device, write'), { code: 'ENOSPC' });
    expect(() =>
      replaceDatabaseAtomically({
        dbPath,
        data: sqliteBytes(['m1', 'm2']),
        verify: () => {},
        logger: memLogger(),
        io: {
          writeFile: (p) => {
            writeFileSync(p, 'half'); // a half-written temp file
            throw err;
          },
        },
      }),
    ).toThrow(UpgradeFailedError);
    expect(Buffer.compare(readFileSync(dbPath), Buffer.from(old))).toBe(0);
    expect(existsSync(migratingPathFor(dbPath))).toBe(false);
  });

  it('the thrown error is kind "replace", names the cause, and says the data is unchanged', () => {
    writeFileSync(dbPath, sqliteBytes(['m1']));
    let caught: unknown;
    try {
      replaceDatabaseAtomically({
        dbPath,
        data: sqliteBytes(['m1', 'm2']),
        verify: () => {
          throw new Error('integrity_check: page 3 is never used');
        },
        logger: memLogger(),
      });
    } catch (e) {
      caught = e;
    }
    expect(caught).toBeInstanceOf(UpgradeFailedError);
    expect((caught as UpgradeFailedError).kind).toBe('replace');
    expect((caught as UpgradeFailedError).detail).toContain('page 3 is never used');
  });

  it('a verification failure leaves the original byte-identical and removes the temp file', () => {
    const old = sqliteBytes(['m1']);
    writeFileSync(dbPath, old);
    expect(() =>
      replaceDatabaseAtomically({
        dbPath,
        data: sqliteBytes(['m1', 'm2']),
        verify: () => {
          throw new Error('integrity_check: not ok');
        },
        logger: memLogger(),
      }),
    ).toThrow(UpgradeFailedError);
    expect(Buffer.compare(readFileSync(dbPath), Buffer.from(old))).toBe(0);
    expect(readdirSync(dir)).toEqual(['master.sqlite']);
  });

  it('a short write (size differs from the buffer) fails the verification, original byte-identical', () => {
    const old = sqliteBytes(['m1']);
    writeFileSync(dbPath, old);
    const data = sqliteBytes(['m1', 'm2']);
    let verified = false;
    expect(() =>
      replaceDatabaseAtomically({
        dbPath,
        data,
        verify: () => void (verified = true),
        logger: memLogger(),
        io: { writeFile: (p, d) => writeFileSync(p, d.subarray(0, d.length - 100)) },
      }),
    ).toThrow(/size/);
    expect(verified).toBe(false);
    expect(Buffer.compare(readFileSync(dbPath), Buffer.from(old))).toBe(0);
    expect(existsSync(migratingPathFor(dbPath))).toBe(false);
  });

  it('a rename refused by Windows (EBUSY) is retried and then succeeds', () => {
    writeFileSync(dbPath, sqliteBytes(['m1']));
    const next = sqliteBytes(['m1', 'm2']);
    let calls = 0;
    const log = memLogger();
    replaceDatabaseAtomically({
      dbPath,
      data: next,
      verify: () => {},
      logger: log,
      retryDelayMs: 1,
      io: {
        rename: (from, to) => {
          calls++;
          if (calls < 3) throw Object.assign(new Error('EBUSY: resource busy or locked'), { code: 'EBUSY' });
          renameSync(from, to);
        },
      },
    });
    expect(calls).toBe(3);
    expect(Buffer.compare(readFileSync(dbPath), Buffer.from(next))).toBe(0);
    expect(log.lines.join('\n')).toMatch(/EBUSY/);
  });

  it('a rename that keeps failing (EPERM) leaves the original untouched and removes the temp file', () => {
    const old = sqliteBytes(['m1']);
    writeFileSync(dbPath, old);
    let calls = 0;
    expect(() =>
      replaceDatabaseAtomically({
        dbPath,
        data: sqliteBytes(['m1', 'm2']),
        verify: () => {},
        logger: memLogger(),
        retryDelayMs: 1,
        io: {
          rename: () => {
            calls++;
            throw Object.assign(new Error('EPERM: operation not permitted, rename'), { code: 'EPERM' });
          },
        },
      }),
    ).toThrow(/EPERM/);
    expect(calls).toBeGreaterThan(1);
    expect(Buffer.compare(readFileSync(dbPath), Buffer.from(old))).toBe(0);
    expect(existsSync(migratingPathFor(dbPath))).toBe(false);
  });

  it('a directory fsync the platform refuses (EISDIR / EPERM on Windows) does not fail the replace', () => {
    writeFileSync(dbPath, sqliteBytes(['m1']));
    const next = sqliteBytes(['m1', 'm2']);
    replaceDatabaseAtomically({
      dbPath,
      data: next,
      verify: () => {},
      logger: memLogger(),
      io: {
        fsyncDir: () => {
          throw Object.assign(new Error('EISDIR: illegal operation on a directory'), { code: 'EISDIR' });
        },
      },
    });
    expect(Buffer.compare(readFileSync(dbPath), Buffer.from(next))).toBe(0);
  });

  it('a stale temp file from an earlier crash is replaced, never renamed into place', () => {
    writeFileSync(dbPath, sqliteBytes(['m1']));
    writeFileSync(migratingPathFor(dbPath), 'truncated garbage from a crash');
    const next = sqliteBytes(['m1', 'm2']);
    replaceDatabaseAtomically({ dbPath, data: next, verify: () => {}, logger: memLogger() });
    expect(Buffer.compare(readFileSync(dbPath), Buffer.from(next))).toBe(0);
  });
});

describe('removeStaleMigratingFile (U1)', () => {
  it('deletes a leftover master.sqlite.migrating and logs it; the database is not touched', () => {
    const old = sqliteBytes(['m1']);
    writeFileSync(dbPath, old);
    writeFileSync(migratingPathFor(dbPath), 'half');
    const log = memLogger();
    removeStaleMigratingFile(dbPath, log);
    expect(existsSync(migratingPathFor(dbPath))).toBe(false);
    expect(Buffer.compare(readFileSync(dbPath), Buffer.from(old))).toBe(0);
    expect(log.lines.join('\n')).toContain('master.sqlite.migrating');
  });
  it('does nothing when there is none', () => {
    const log = memLogger();
    removeStaleMigratingFile(dbPath, log);
    expect(log.lines).toEqual([]);
  });
});

describe('verifyMigratedFile (U1)', () => {
  it('passes a sound file that holds every migration just applied', () => {
    writeFileSync(dbPath, sqliteBytes(['m1', 'm2', 'm3']));
    expect(() => verifyMigratedFile(SQL, dbPath, ['m2', 'm3'])).not.toThrow();
  });
  it('fails when a migration just applied is missing from _app_migrations', () => {
    writeFileSync(dbPath, sqliteBytes(['m1', 'm2']));
    expect(() => verifyMigratedFile(SQL, dbPath, ['m2', 'm3'])).toThrow(/m3/);
  });
  it('fails on a truncated file', () => {
    const bytes = sqliteBytes(['m1']);
    writeFileSync(dbPath, bytes.subarray(0, 1000));
    expect(() => verifyMigratedFile(SQL, dbPath, ['m1'])).toThrow();
  });
});

describe('unfinishedWriteDecision (U2)', () => {
  const clean = { journal: null, wal: null };
  it('no side files, or empty ones: migrate without a recovery', () => {
    expect(unfinishedWriteDecision(clean)).toEqual({ action: 'migrate' });
    expect(unfinishedWriteDecision({ journal: 0, wal: 0 })).toEqual({ action: 'migrate' });
  });
  it('a non-empty rollback journal or WAL: recover first', () => {
    expect(unfinishedWriteDecision({ journal: 4096, wal: null })).toEqual({ action: 'recover' });
    expect(unfinishedWriteDecision({ journal: null, wal: 8192 })).toEqual({ action: 'recover' });
  });
  it('recovered and the side files are gone or empty: migrate', () => {
    expect(unfinishedWriteDecision({ journal: 4096, wal: null }, { ok: true, after: clean })).toEqual({ action: 'migrate' });
    expect(unfinishedWriteDecision({ journal: null, wal: 8192 }, { ok: true, after: { journal: null, wal: 0 } })).toEqual({
      action: 'migrate',
    });
  });
  it('the recovery failed: refuse, naming the cause', () => {
    const d = unfinishedWriteDecision({ journal: 4096, wal: null }, { ok: false, error: 'SQLITE_BUSY', after: { journal: 4096, wal: null } });
    expect(d.action).toBe('refuse');
    expect(d.action === 'refuse' && d.reason).toContain('SQLITE_BUSY');
  });
  it('recovered but a side file is still not empty: refuse, naming it', () => {
    const d = unfinishedWriteDecision({ journal: 4096, wal: null }, { ok: true, after: { journal: 512, wal: null } });
    expect(d.action).toBe('refuse');
    expect(d.action === 'refuse' && d.reason).toContain('-journal');
  });
});

describe('a cold journal (power cut before the write began)', () => {
  const size = { journal: 49760, wal: null };
  it('recovered and the journal left is cold: migrate', () => {
    expect(unfinishedWriteDecision(size, { ok: true, after: size, coldJournal: true })).toEqual({ action: 'migrate' });
  });
  it('a cold journal excuses neither a WAL nor a failed recovery', () => {
    expect(unfinishedWriteDecision(size, { ok: true, after: { journal: 512, wal: 8192 }, coldJournal: true })).toEqual({
      action: 'refuse',
      reason: 'still present after recovery: -wal (8192 bytes)',
    });
    expect(unfinishedWriteDecision(size, { ok: false, error: 'x', after: size, coldJournal: true }).action).toBe('refuse');
  });
  it('isColdJournal: only a non-empty journal whose first byte is zero', () => {
    expect(isColdJournal(dbPath)).toBe(false);
    writeFileSync(dbPath + '-journal', '');
    expect(isColdJournal(dbPath)).toBe(false);
    // Magic and record count never written, the rest of the header and the pages are there.
    writeFileSync(dbPath + '-journal', Buffer.concat([Buffer.alloc(12), Buffer.alloc(500, 7)]));
    expect(isColdJournal(dbPath)).toBe(true);
    writeFileSync(dbPath + '-journal', Buffer.from([0xd9, 0xd5, 0x05, 0xf9, 0x20, 0xa1, 0x63, 0xd7]));
    expect(isColdJournal(dbPath)).toBe(false);
  });
});

describe('sideFileSizes (U2)', () => {
  it('reports the size of each side file, null when absent', () => {
    writeFileSync(dbPath, 'db');
    expect(sideFileSizes(dbPath)).toEqual({ journal: null, wal: null });
    writeFileSync(dbPath + '-journal', 'abc');
    writeFileSync(dbPath + '-wal', '');
    expect(sideFileSizes(dbPath)).toEqual({ journal: 3, wal: 0 });
  });
});

describe('startupFailureDialog (U5)', () => {
  const B = 'C:\\Users\\kassa\\AppData\\Roaming\\@chayxana\\master\\data\\backups\\master-before-0.2.0-20261129-091500.sqlite';
  const LOG = 'C:\\Users\\kassa\\AppData\\Roaming\\@chayxana\\master\\logs\\startup.log';

  it('a failed migration: the exact Uzbek body, the backup path, the technical cause on the last line', () => {
    const d = startupFailureDialog(new UpgradeFailedError('migrate', 'near "ALTR": syntax error', B), LOG);
    expect(d.title).toBe('Dastur ishga tushmadi');
    expect(d.body).toBe(
      "Ma'lumotlar bazasini yangilab bo'lmadi. Ma'lumotlaringiz o'zgarmagan.\n" +
        `Zaxira nusxa: ${B}\n` +
        'Dasturchiga shu oynani suratga olib yuboring.\n' +
        'near "ALTR": syntax error',
    );
  });

  it('a failed replace says the data is unchanged and names the backup', () => {
    const d = startupFailureDialog(new UpgradeFailedError('replace', 'EBUSY: resource busy or locked, rename', B), LOG);
    expect(d.body.split('\n')).toEqual([
      "Yangilangan ma'lumotlar bazasini saqlab bo'lmadi. Ma'lumotlaringiz o'zgarmagan.",
      `Zaxira nusxa: ${B}`,
      'Dasturchiga shu oynani suratga olib yuboring.',
      'EBUSY: resource busy or locked, rename',
    ]);
  });

  it('an unfinished write names the situation and the backup taken before the recovery', () => {
    const d = startupFailureDialog(new UpgradeFailedError('unfinished-write', 'still present after recovery: -journal (512 bytes)', B), LOG);
    const lines = d.body.split('\n');
    expect(lines[0]).toMatch(/^Ma'lumotlar bazasida tugallanmagan yozuv bor/);
    expect(lines).toContain(`Zaxira nusxa: ${B}`);
    expect(lines.at(-1)).toBe('still present after recovery: -journal (512 bytes)');
  });

  it('a failed backup on a full disk says how much space is needed', () => {
    const d = startupFailureDialog(new UpgradeFailedError('backup', 'ENOSPC: no space left on device', null, 85 * 1024 * 1024 + 1), LOG);
    const lines = d.body.split('\n');
    expect(lines[0]).toBe("Ma'lumotlar bazasining zaxira nusxasini yaratib bo'lmadi. Yangilanish to'xtatildi, ma'lumotlaringiz o'zgarmagan.");
    expect(lines).toContain("Diskda joy yetarli emas: kamida 86 MB bo'sh joy kerak.");
    expect(lines.at(-1)).toBe('ENOSPC: no space left on device');
  });

  it('a BackupFailedError from db-backup is shown as a backup failure', () => {
    const d = startupFailureDialog(new BackupFailedError('EACCES: permission denied'), LOG);
    expect(d.body.split('\n')[0]).toMatch(/zaxira nusxasini yaratib bo'lmadi/);
    expect(d.body).not.toMatch(/Diskda joy/);
  });

  it('no backup was needed (a fresh database): says so instead of a path', () => {
    const d = startupFailureDialog(new UpgradeFailedError('migrate', 'boom', null), LOG);
    expect(d.body.split('\n')[1]).toBe("Zaxira nusxa: olinmagan (yangi ma'lumotlar bazasi)");
  });

  it('any other start-up error: Uzbek title and text, the log path, the cause last', () => {
    const d = startupFailureDialog(new Error('listen EADDRINUSE: address already in use :::4000'), LOG);
    expect(d.title).toBe('Dastur ishga tushmadi');
    const lines = d.body.split('\n');
    expect(lines[0]).toBe("Dasturni ishga tushirib bo'lmadi.");
    expect(lines).toContain(`Jurnal: ${LOG}`);
    expect(lines.at(-1)).toBe('listen EADDRINUSE: address already in use :::4000');
    expect(startupFailureDialog('plain string', LOG).body.split('\n').at(-1)).toBe('plain string');
  });
});

describe('the packaged migrations run in sql.js, the way the till applies them', () => {
  it('every migration.sql applies in order; waiter_pay_since is the UTC date; the U6 relabel runs', () => {
    const migrations = join(__dirname, '..', '..', 'prisma', 'migrations');
    const ids = readdirSync(migrations, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name).sort();
    expect(ids).toContain('20261006100000_written_off_debt_status');
    const db = new SQL.Database();
    try {
      for (const id of ids) {
        const file = join(migrations, id, 'migration.sql');
        if (existsSync(file)) db.exec(readFileSync(file, 'utf8'));
      }
      const since = db.exec(`SELECT value FROM "Setting" WHERE key = 'waiter_pay_since'`)[0]?.values[0]?.[0];
      // date('now') in SQLite is the UTC date = the Tashkent trading date (the day starts 05:00 = 00:00 UTC).
      expect(since).toBe(new Date().toISOString().slice(0, 10));
      expect(db.exec('PRAGMA integrity_check')[0]?.values[0]?.[0]).toBe('ok');
    } finally {
      db.close();
    }
  });
});
