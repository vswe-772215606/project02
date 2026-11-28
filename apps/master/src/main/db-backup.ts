import { createHash } from 'node:crypto';
import { constants, copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { UpgradeFailedError } from './db-upgrade';
import type { StartupLogger } from './startup-log';

/** How many `master-before-*.sqlite` backups survive a successful migration. */
export const BACKUP_KEEP = 5;

const SIDE_SUFFIXES = ['-wal', '-shm', '-journal'] as const;
/** `master-before-<version>-<stamp>[-<n>].sqlite`; temporary `.partial` copies deliberately do not match. */
const BACKUP_NAME = /^master-before-.+-(\d{8}-\d{6})(?:-(\d+))?\.sqlite$/;
const PARTIAL_NAME = /^master-before-.+\.sqlite(?:-wal|-shm|-journal)?\.partial$/;
const PARTIAL_SUFFIX = '.partial';

const pad = (n: number, w = 2): string => String(n).padStart(w, '0');

/** YYYYMMDD-HHmmss in Tashkent time (UTC+5, no DST), without machine-local date APIs. */
export function tashkentStamp(now: Date): string {
  const t = new Date(now.getTime() + 5 * 3600_000);
  return (
    `${pad(t.getUTCFullYear(), 4)}${pad(t.getUTCMonth() + 1)}${pad(t.getUTCDate())}` +
    `-${pad(t.getUTCHours())}${pad(t.getUTCMinutes())}${pad(t.getUTCSeconds())}`
  );
}

export function backupFileName(appVersion: string, now: Date): string {
  return `master-before-${appVersion}-${tashkentStamp(now)}.sqlite`;
}

export function backupDirFor(dbPath: string): string {
  return join(dirname(dbPath), 'backups');
}

export type BackupDecision = { backup: true } | { backup: false; reason: string };

export function shouldBackup(input: {
  dbExists: boolean;
  appliedCount: number;
  pendingCount: number;
}): BackupDecision {
  if (!input.dbExists) return { backup: false, reason: 'database file does not exist yet (fresh install)' };
  if (input.appliedCount === 0) return { backup: false, reason: 'database has no applied migrations yet' };
  if (input.pendingCount === 0) return { backup: false, reason: 'no pending migrations' };
  return { backup: true };
}

/**
 * Names of old backups to delete: everything but the `keep` newest by embedded timestamp.
 * `protectedName` (the backup just made) is always kept and counts as one of the `keep`,
 * whatever its timestamp sorts as.
 */
export function selectBackupsToPrune(fileNames: readonly string[], keep: number, protectedName?: string): string[] {
  const backups = fileNames
    .map((name) => {
      const m = BACKUP_NAME.exec(name);
      return { name, stamp: m?.[1], seq: m?.[2] === undefined ? 1 : Number(m[2]) };
    })
    .filter((b): b is { name: string; stamp: string; seq: number } => b.stamp !== undefined)
    .sort((a, b) =>
      a.stamp !== b.stamp ? a.stamp.localeCompare(b.stamp) : a.seq !== b.seq ? a.seq - b.seq : a.name.localeCompare(b.name),
    );
  const hasProtected = protectedName !== undefined && backups.some((b) => b.name === protectedName);
  const others = backups.filter((b) => b.name !== protectedName);
  const keepOthers = Math.max(0, keep - (hasProtected ? 1 : 0));
  return others.slice(0, Math.max(0, others.length - keepOthers)).map((b) => b.name);
}

/** Leftover temporary copies (`*.partial`) from a failed run. Never counted as backups. */
export function selectPartialsToRemove(fileNames: readonly string[]): string[] {
  return fileNames.filter((n) => PARTIAL_NAME.test(n));
}

export type CopyFn = (from: string, to: string) => void;

const UZ_FAIL = (detail: string): string =>
  `Ma'lumotlar bazasining zaxira nusxasini yaratib bo'lmadi (${detail}). ` +
  `Yangilanish to'xtatildi, ma'lumotlar bazasi o'zgartirilmadi.`;

/** The backup could not be made; the database was left untouched. Message is Uzbek. */
export class BackupFailedError extends UpgradeFailedError {
  /** `neededBytes`: free space the upgrade needs, when the copy failed on a full disk. */
  constructor(detail: string, neededBytes: number | null = null) {
    super('backup', detail, null, neededBytes, UZ_FAIL(detail));
    this.name = 'BackupFailedError';
  }
}

export interface BackupInput {
  dbPath: string;
  appVersion: string;
  now: Date;
  logger: StartupLogger;
  appliedCount: number;
  pendingCount: number;
  /** Injectable for tests; defaults to an exclusive fs.copyFileSync (never overwrites). */
  copy?: CopyFn;
  /** Back up whenever the file exists, whatever the migration counts (before an unfinished-write recovery). */
  force?: boolean;
}

const exclusiveCopy: CopyFn = (from, to) => copyFileSync(from, to, constants.COPYFILE_EXCL);

const sha256 = (file: string): string => createHash('sha256').update(readFileSync(file)).digest('hex');

function sameContent(a: string, b: string): boolean {
  return statSync(a).size === statSync(b).size && sha256(a) === sha256(b);
}

/**
 * An existing backup whose database file and side files are byte-identical to the current
 * ones (size first, then sha256), so a start-up crash loop does not copy the same bytes again.
 */
function findReusableBackup(dbPath: string, dir: string): string | null {
  let names: string[];
  try {
    names = readdirSync(dir);
  } catch {
    return null;
  }
  const candidates = names.filter((n) => BACKUP_NAME.test(n)).sort().reverse();
  for (const name of candidates) {
    const backup = join(dir, name);
    try {
      if (!sameContent(dbPath, backup)) continue;
      const ok = SIDE_SUFFIXES.every((suffix) => {
        const src = existsSync(dbPath + suffix);
        const dst = existsSync(backup + suffix);
        return src === dst && (!src || sameContent(dbPath + suffix, backup + suffix));
      });
      if (ok) return backup;
    } catch {
      // unreadable candidate: not reusable
    }
  }
  return null;
}

/** `<name>.sqlite`, then `<name>-2.sqlite`, `-3`, ... : the first name no file (or leftover temp) uses. */
function freeTarget(dir: string, fileName: string): string {
  const stem = fileName.replace(/\.sqlite$/, '');
  for (let n = 1; ; n++) {
    const target = join(dir, n === 1 ? fileName : `${stem}-${n}.sqlite`);
    if (!existsSync(target)) return target;
  }
}

/**
 * Copies the database (and any SQLite side files) to `<dataDir>/backups/` and verifies the
 * sizes. Returns the backup path, or null when no backup is needed. Never overwrites an
 * existing backup: a taken name gets a `-2`, `-3`, ... suffix. Files are copied to
 * `<final>.partial`, verified, then renamed, so a half-written copy never looks like a backup.
 * An unchanged database that already has an identical backup reuses it. Throws
 * BackupFailedError (Uzbek message) if the copy fails; the source is never written to, and
 * only files this call created are cleaned up.
 */
export function backupBeforeMigrating(input: BackupInput): string | null {
  const { dbPath, appVersion, now, logger } = input;
  const dbExists = existsSync(dbPath);
  const decision: BackupDecision = input.force
    ? dbExists
      ? { backup: true }
      : { backup: false, reason: 'database file does not exist' }
    : shouldBackup({ dbExists, appliedCount: input.appliedCount, pendingCount: input.pendingCount });
  if (!decision.backup) {
    logger.info(`database backup not needed: ${decision.reason}`);
    return null;
  }

  const copy = input.copy ?? exclusiveCopy;
  const dir = backupDirFor(dbPath);
  const reusable = findReusableBackup(dbPath, dir);
  if (reusable) {
    logger.info(`database backup reused (unchanged database already saved): ${reusable} (${statSync(reusable).size} bytes)`);
    return reusable;
  }

  const created: string[] = []; // only files this call made
  let neededBytes = 0;
  try {
    mkdirSync(dir, { recursive: true });
    const target = freeTarget(dir, backupFileName(appVersion, now));
    const pairs: Array<[string, string]> = [[dbPath, target]];
    for (const suffix of SIDE_SUFFIXES) {
      if (existsSync(dbPath + suffix)) pairs.push([dbPath + suffix, target + suffix]);
    }
    // On a full disk: the copy, plus the migrated database written beside the live one.
    neededBytes = pairs.reduce((sum, [from]) => sum + statSync(from).size, 0) + statSync(dbPath).size;
    const staged: Array<[string, string]> = [];
    for (const [from, to] of pairs) {
      const partial = to + PARTIAL_SUFFIX;
      rmSync(partial, { force: true }); // a leftover temp from an earlier failed run is not a backup
      created.push(partial);
      copy(from, partial);
      if (!existsSync(partial)) throw new Error(`copy missing: ${basename(partial)}`);
      const want = statSync(from).size;
      const got = statSync(partial).size;
      if (want !== got) throw new Error(`size mismatch for ${basename(to)}: ${got} != ${want}`);
      staged.push([partial, to]);
    }
    for (const [partial, to] of staged) {
      if (existsSync(to)) throw new Error(`backup name taken meanwhile: ${basename(to)}`);
      renameSync(partial, to);
      created.push(to);
    }
    logger.info(`database backup saved: ${target} (${statSync(target).size} bytes)`);
    return target;
  } catch (error) {
    for (const f of created) {
      try {
        rmSync(f, { force: true });
      } catch {
        // best effort: a partial copy is only clutter
      }
    }
    const detail = error instanceof Error ? error.message : String(error);
    logger.error(`database backup failed: ${detail}`);
    const diskFull = typeof error === 'object' && error !== null && (error as { code?: unknown }).code === 'ENOSPC';
    throw new BackupFailedError(detail, diskFull && neededBytes > 0 ? neededBytes : null);
  }
}

/**
 * Deletes all but the `keep` newest backups (and their side files), always keeping
 * `justMadePath` if given, plus leftover `.partial` copies. Never throws.
 */
export function pruneBackups(backupDir: string, keep: number, logger: StartupLogger, justMadePath?: string): void {
  try {
    const names = readdirSync(backupDir);
    for (const name of selectPartialsToRemove(names)) {
      rmSync(join(backupDir, name), { force: true });
      logger.info(`leftover partial backup removed: ${name}`);
    }
    for (const name of selectBackupsToPrune(names, keep, justMadePath ? basename(justMadePath) : undefined)) {
      for (const f of [name, ...SIDE_SUFFIXES.map((s) => name + s)]) {
        rmSync(join(backupDir, f), { force: true });
      }
      logger.info(`old database backup removed: ${name}`);
    }
  } catch (error) {
    logger.error(`could not prune old database backups: ${error instanceof Error ? error.message : String(error)}`);
  }
}

export interface MigrationSteps {
  /** Saves a copy; returns its path, or null when none was needed. Throws if it cannot. */
  backup: () => string | null;
  /** Applies migrations and writes the database. Returns true when the file was written. */
  migrate: () => boolean;
  /** Prunes old backups, keeping the one just made. */
  prune: (backupPath: string) => void;
  logger: StartupLogger;
}

/**
 * The call sequence: back up, then migrate, then prune. A failed backup stops everything
 * before the database is touched (Uzbek error); a failed migrate skips the prune so the
 * backup stays; a failed prune is logged, not thrown.
 */
export function migrateWithBackup(steps: MigrationSteps): void {
  let backupPath: string | null;
  try {
    backupPath = steps.backup();
  } catch (error) {
    if (error instanceof BackupFailedError) throw error;
    throw new BackupFailedError(error instanceof Error ? error.message : String(error));
  }
  let wrote: boolean;
  try {
    wrote = steps.migrate();
  } catch (error) {
    // Migrations run on an in-memory copy and the file is replaced only after a verified
    // write, so the live database is unchanged here: say so, and where the backup is.
    if (error instanceof UpgradeFailedError) {
      error.backupPath ??= backupPath;
      throw error;
    }
    const detail = error instanceof Error ? error.message : String(error);
    steps.logger.error(`migration failed, database left as it was: ${detail}`);
    throw new UpgradeFailedError('migrate', detail, backupPath);
  }
  if (backupPath && wrote) {
    try {
      steps.prune(backupPath);
    } catch (error) {
      steps.logger.error(`could not prune old database backups: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
}
