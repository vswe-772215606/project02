import { createHash } from 'crypto';
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'fs';
import { createRequire } from 'module';
import { dirname, join } from 'path';
import { pathToFileURL } from 'url';
import { app, dialog } from 'electron';
import initSqlJs, { type SqlJsStatic } from 'sql.js';
import bcrypt from 'bcryptjs';
import { setupPrismaRuntime } from './prisma-runtime';
import { backupBeforeMigrating, backupDirFor, BACKUP_KEEP, migrateWithBackup, pruneBackups } from './db-backup';
import {
  isColdJournal,
  removeStaleMigratingFile,
  replaceDatabaseAtomically,
  sideFileSizes,
  unfinishedWriteDecision,
  UpgradeFailedError,
  verifyMigratedFile,
} from './db-upgrade';
import { singleConnectionUrl } from './server/lib/sqlite-url';
import {
  DATABASE_MARKER,
  missingDatabaseDecision,
  missingDatabasePrompt,
  StartupDeclinedError,
  type BackupFile,
} from './missing-database';
import type { StartupLogger } from './startup-log';

let bootstrapPromise: Promise<void> | null = null;

const localRequire = createRequire(__filename);

function toSqliteUrl(filePath: string): string {
  // file:///C:/path → file:C:/path (Prisma Windows SQLite format)
  // file:///home/user → file:/home/user (Prisma Unix SQLite format)
  return pathToFileURL(filePath).href.replace(/^file:\/\/\/([A-Za-z]:)/, 'file:$1');
}

function computeChecksum(sql: string): string {
  // Normalize line endings before hashing so the checksum is identical whether
  // the migration file was checked out with LF (mac/Linux) or CRLF (Windows /
  // git autocrlf). Without this, a Windows-built installer hashes the very same
  // SQL differently than a mac-built one and refuses to boot on an existing DB
  // (the v0.1.0 "Migration checksum mismatch" incident — the SQL never changed,
  // only the line endings). The repo's stored checksums were computed on LF, so
  // normalizing to LF reproduces them exactly.
  const normalized = sql.replace(/\r\n/g, '\n');
  return createHash('sha256').update(normalized, 'utf8').digest('hex');
}

/**
 * Lets real SQLite (Prisma's query engine, which honours a rollback journal and a WAL) open the
 * file once: a hot journal is rolled back, a WAL is checkpointed into the main file. A client of
 * its own, disconnected before sql.js reads the file; the app's own client is created later.
 */
async function recoverWithSqlite(
  dbPath: string,
  hasWal: boolean,
  logger: StartupLogger,
): Promise<{ ok: boolean; error?: string }> {
  const { PrismaClient } = await import('@prisma/client');
  const client = new PrismaClient({ datasourceUrl: singleConnectionUrl(toSqliteUrl(dbPath)) });
  try {
    await client.$connect();
    if (hasWal) await client.$queryRawUnsafe('PRAGMA wal_checkpoint(TRUNCATE)');
    // Any read of the file makes SQLite check for, and roll back, a hot journal.
    await client.$queryRawUnsafe('SELECT count(*) AS n FROM sqlite_master');
    return { ok: true };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    logger.error(`SQLite recovery of the unfinished write failed: ${message}`);
    return { ok: false, error: message };
  } finally {
    await client.$disconnect().catch(() => undefined);
  }
}

/**
 * A non-empty `-journal` / `-wal` beside the database means the old app stopped mid-write.
 * Back it up as it is (side files included), let real SQLite recover it, and check the side
 * files are gone or empty. A cold journal (see `isColdJournal`) stays where it is; the database
 * must then pass an integrity check. Returns the backup path (null when there was nothing to recover);
 * throws an 'unfinished-write' UpgradeFailedError when the recovery did not finish.
 */
async function recoverUnfinishedWrite(
  SQL: SqlJsStatic,
  dbPath: string,
  appVersion: string,
  logger: StartupLogger,
): Promise<string | null> {
  if (!existsSync(dbPath)) return null;
  const before = sideFileSizes(dbPath);
  if (unfinishedWriteDecision(before).action === 'migrate') return null;

  logger.error(
    `unfinished write beside the database (journal ${before.journal ?? 'none'} bytes, wal ${before.wal ?? 'none'} bytes): ` +
      'backing it up, then letting SQLite recover it',
  );
  // Throws BackupFailedError (Uzbek) before anything is touched.
  const backupPath = backupBeforeMigrating({
    dbPath, appVersion, now: new Date(), logger, appliedCount: 0, pendingCount: 0, force: true,
  });
  const recovery = await recoverWithSqlite(dbPath, (before.wal ?? 0) > 0, logger);
  const coldJournal = recovery.ok && isColdJournal(dbPath);
  const decision = unfinishedWriteDecision(before, { ...recovery, after: sideFileSizes(dbPath), coldJournal });
  if (decision.action !== 'migrate') {
    const reason = decision.action === 'refuse' ? decision.reason : 'recovery not attempted';
    logger.error(`not migrating: ${reason}`);
    throw new UpgradeFailedError('unfinished-write', reason, backupPath);
  }
  if (coldJournal) {
    try {
      verifyMigratedFile(SQL, dbPath, []);
    } catch (error) {
      const reason = `cold journal, database damaged: ${error instanceof Error ? error.message : String(error)}`;
      logger.error(`not migrating: ${reason}`);
      throw new UpgradeFailedError('unfinished-write', reason, backupPath);
    }
    logger.info('the journal was never activated (power cut before the write began); database intact, starting');
    return backupPath;
  }
  logger.info('unfinished write recovered by SQLite; side files gone or empty');
  return backupPath;
}

async function applyMigrationsInProcess(
  dbPath: string,
  migrationsDir: string,
  logger: StartupLogger,
  appVersion: string,
): Promise<void> {
  // Locate the sql.js WASM file alongside the package entry.
  // Electron's patched fs reads it correctly from inside the asar.
  const sqlJsEntry = localRequire.resolve('sql.js');
  const SQL = await initSqlJs({
    locateFile: (filename: string) => join(dirname(sqlJsEntry), filename),
  });

  // A temp file from a start that died mid-write is never the database.
  removeStaleMigratingFile(dbPath, logger);
  // Before sql.js reads the file (it ignores a journal): back up, then let SQLite recover.
  const recoveryBackup = await recoverUnfinishedWrite(SQL, dbPath, appVersion, logger);

  const dbBuf = existsSync(dbPath) ? readFileSync(dbPath) : null;
  const db = new SQL.Database(dbBuf ? new Uint8Array(dbBuf) : undefined);
  let dirty = false;

  try {
    const hasTable = db.exec(
      `SELECT name FROM sqlite_master WHERE type='table' AND name='_app_migrations'`,
    ).length > 0;

    if (!hasTable) {
      db.run(`
        CREATE TABLE _app_migrations (
          id         TEXT PRIMARY KEY,
          checksum   TEXT NOT NULL,
          applied_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
        )
      `);
      dirty = true;
    }

    const migrationDirs = readdirSync(migrationsDir, { withFileTypes: true })
      .filter((e) => e.isDirectory())
      .map((e) => e.name)
      .sort();

    logger.info(`found ${migrationDirs.length} migration(s) in ${migrationsDir}`);

    // Nothing has been written yet (sql.js works on an in-memory copy). If this start will
    // apply migrations to a database that already holds applied ones, save a copy first;
    // a failed copy throws here and the file is left untouched.
    const applied = new Set<string>();
    if (hasTable) {
      for (const row of db.exec('SELECT id FROM _app_migrations')[0]?.values ?? []) {
        applied.add(String(row[0]));
      }
    }
    const pendingCount = migrationDirs.filter(
      (id) => existsSync(join(migrationsDir, id, 'migration.sql')) && !applied.has(id),
    ).length;

    const migrateAndWrite = (): boolean => {
      const appliedNow: string[] = [];
      for (const migrationId of migrationDirs) {
        const sqlPath = join(migrationsDir, migrationId, 'migration.sql');
        if (!existsSync(sqlPath)) {
          logger.info(`migration ${migrationId}: no migration.sql, skipping`);
          continue;
        }

        const migrationSql = readFileSync(sqlPath, 'utf8');
        const checksum = computeChecksum(migrationSql);

        const stmt = db.prepare('SELECT checksum FROM _app_migrations WHERE id = ?');
        stmt.bind([migrationId]);
        const hasRow = stmt.step();
        const existingChecksum = hasRow ? (stmt.getAsObject()['checksum'] as string) : undefined;
        stmt.free();

        if (existingChecksum !== undefined) {
          if (existingChecksum !== checksum) {
            // Already applied (matched by name) but the stored checksum differs.
            // The SQL of an applied migration is NEVER re-run, so refusing to boot
            // here helps no one — it just bricks the POS (as v0.1.0 did on a pure
            // line-ending difference). Heal the stored checksum and continue.
            // Genuinely new schema must always be a NEW migration, so we are never
            // skipping un-applied DDL by doing this.
            logger.error(
              `migration ${migrationId}: checksum drift — stored ${existingChecksum}, ` +
              `current ${checksum}. Reconciling stored checksum and continuing ` +
              `(applied migrations are not re-executed).`,
            );
            db.run('UPDATE _app_migrations SET checksum = ? WHERE id = ?', [checksum, migrationId]);
            dirty = true;
            continue;
          }
          logger.info(`migration ${migrationId}: skipped (already applied)`);
          continue;
        }

        logger.info(`migration ${migrationId}: applying`);
        db.exec(migrationSql);
        db.run('INSERT INTO _app_migrations (id, checksum) VALUES (?, ?)', [migrationId, checksum]);
        appliedNow.push(migrationId);
        dirty = true;
        logger.info(`migration ${migrationId}: applied`);
      }

      // Nothing applied and nothing healed: the file is not rewritten at all.
      if (dirty) {
        replaceDatabaseAtomically({
          dbPath,
          data: db.export(),
          verify: (tempPath) => verifyMigratedFile(SQL, tempPath, appliedNow),
          logger,
        });
      }
      return dirty;
    };

    migrateWithBackup({
      // The backup taken before a recovery is this start's backup; otherwise take one now.
      backup: () =>
        recoveryBackup ??
        backupBeforeMigrating({
          dbPath,
          appVersion,
          now: new Date(),
          logger,
          appliedCount: applied.size,
          pendingCount,
        }),
      migrate: migrateAndWrite,
      prune: (backupPath) => pruneBackups(backupDirFor(dbPath), BACKUP_KEEP, logger, backupPath),
      logger,
    });
  } finally {
    db.close();
  }
}

function listBackupFiles(backupDir: string): BackupFile[] {
  if (!existsSync(backupDir)) return [];
  const files: BackupFile[] = [];
  for (const name of readdirSync(backupDir)) {
    try {
      const stat = statSync(join(backupDir, name));
      if (stat.isFile()) files.push({ name, mtimeMs: stat.mtimeMs, bytes: stat.size });
    } catch {
      // A file that vanished or cannot be read is not a backup to offer.
    }
  }
  return files;
}

/**
 * The database file is gone but was here before (missing-database.ts): ask
 * instead of seeding an empty till. Restores the newest backup, goes on empty,
 * or throws StartupDeclinedError — each only on the operator's own answer.
 */
function guardMissingDatabase(dbPath: string, logger: StartupLogger): void {
  const dbDir = dirname(dbPath);
  const backupDir = backupDirFor(dbPath);
  const decision = missingDatabaseDecision({
    databaseExists: existsSync(dbPath),
    markerExists: existsSync(join(dbDir, DATABASE_MARKER)),
    backups: listBackupFiles(backupDir),
  });
  if (decision.action === 'proceed') return;

  logger.error(
    `database file is missing but was here before (newest backup: ${decision.newest?.name ?? 'none'}); asking the operator`,
  );
  const prompt = missingDatabasePrompt(decision.newest);
  const answer = dialog.showMessageBoxSync({
    type: 'error',
    title: prompt.title,
    message: prompt.message,
    detail: prompt.detail,
    buttons: prompt.buttons,
    defaultId: prompt.defaultIndex,
    cancelId: prompt.cancelIndex,
    noLink: true,
  });
  const choice = prompt.choices[answer] ?? 'quit';
  logger.info(`missing database: the operator chose "${choice}"`);

  if (choice === 'quit') throw new StartupDeclinedError();
  if (choice === 'restore' && decision.newest) {
    // Copy, then rename: a copy that dies half-way never sits under the database's name.
    const partial = `${dbPath}.restoring`;
    copyFileSync(join(backupDir, decision.newest.name), partial);
    renameSync(partial, dbPath);
    logger.info(`missing database: restored from ${decision.newest.name}`);
  }
  // 'empty': fall through, and the bootstrap makes a new database as on a first start.
}

/** Written after every good start; its presence is how a lost database is told from a first start. */
function markDatabasePresent(dbPath: string, logger: StartupLogger): void {
  const marker = join(dirname(dbPath), DATABASE_MARKER);
  if (existsSync(marker)) return;
  try {
    writeFileSync(marker, `${new Date().toISOString()}\n`);
  } catch (error) {
    logger.error(`could not write the database marker: ${error instanceof Error ? error.message : String(error)}`);
  }
}

async function seedIfEmpty(logger: StartupLogger): Promise<void> {
  const { getPrisma } = await import('./server/lib/prisma');
  const prisma = getPrisma();

  const count = await prisma.user.count();
  if (count > 0) {
    logger.info('seed: users already present, skipping');
    return;
  }

  logger.info('seed: empty database detected, seeding initial data');

  const hash = (plain: string) => bcrypt.hash(plain, 10);

  await prisma.user.createMany({
    data: [
      {
        id: 'seed-owner',
        username: 'owner',
        passwordHash: await hash('owner123'),
        fullName: 'Owner',
        role: 'OWNER',
        isActive: true,
        failedLogins: 0,
      },
      {
        id: 'seed-admin',
        username: 'admin',
        passwordHash: await hash('admin123'),
        fullName: 'Admin',
        role: 'ADMIN',
        isActive: true,
        failedLogins: 0,
      },
    ],
  });

  await prisma.setting.createMany({
    data: [
      { key: 'admin_printer_name',    value: 'POS-80' },
      { key: 'store_heading',         value: 'Chayxana' },
      { key: 'variance_alert_threshold',    value: '50000' },
      { key: 'monthly_kitchen_overhead_uzs', value: '0' },
      { key: 'system_costing_active_since', value: '' },
      { key: 'alerts_telegram_enabled',   value: 'true' },
      { key: 'alert_discount_threshold',  value: '50000' },
      { key: 'alert_expense_threshold',   value: '500000' },
      { key: 'alert_low_stock_enabled',   value: 'true' },
    ],
  });

  await prisma.expenseCategory.createMany({
    data: [
      { id: 'seed-cat-ingredients', name: 'Mahsulot xaridi', displayOrder: 1, isActive: true },
      { id: 'seed-cat-operational', name: 'Operatsion',      displayOrder: 2, isActive: true },
      // "Egasi oldi" (seed-cat-owner-draw) is not seeded here: migration 20261203110000 inserts it
      // on every database, new or old, before this runs. A second insert would break the unique name.
    ],
  });

  // The passwords are not written here: this log is a plain file on the till.
  logger.info('seed: initial data inserted (logins owner and admin, with the first-start passwords)');
}

export async function bootstrapPackagedWindowsSqlite(
  logger: StartupLogger,
): Promise<void> {
  if (bootstrapPromise) {
    logger.info('SQLite bootstrap already in progress or completed');
    return bootstrapPromise;
  }

  bootstrapPromise = (async () => {
    if (!(app.isPackaged && process.platform === 'win32')) {
      logger.info('Skipping SQLite bootstrap for non-packaged or non-Windows runtime');
      return;
    }

    logger.info('SQLite bootstrap begin');
    logger.info(`userData path: ${app.getPath('userData')}`);

    setupPrismaRuntime();

    const dbDir = join(app.getPath('userData'), 'data');
    const dbPath = join(dbDir, 'master.sqlite');
    mkdirSync(dbDir, { recursive: true });
    logger.info(`SQLite directory ready: ${dbDir}`);

    process.env.DATABASE_URL = toSqliteUrl(dbPath);
    logger.info(`DATABASE_URL set: ${process.env.DATABASE_URL}`);

    const migrationsDir = join(process.resourcesPath, 'prisma', 'migrations');
    logger.info(`migrations dir: ${migrationsDir}`);
    if (!existsSync(migrationsDir)) {
      throw new Error(`Missing packaged migrations directory at ${migrationsDir}`);
    }

    guardMissingDatabase(dbPath, logger);

    logger.info('running in-process SQLite migrations');
    await applyMigrationsInProcess(dbPath, migrationsDir, logger, app.getVersion());
    logger.info('in-process migrations complete');

    logger.info('initializing Prisma Client');
    const { getPrisma } = await import('./server/lib/prisma');
    await getPrisma().$connect();
    logger.info('Prisma Client ready');

    await seedIfEmpty(logger);
    markDatabasePresent(dbPath, logger);
    logger.info('SQLite bootstrap success');
  })().catch((error) => {
    bootstrapPromise = null;
    throw error;
  });

  return bootstrapPromise;
}
