import { copyFileSync, existsSync, mkdirSync, readdirSync, rmSync, statSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import type { StartupLogger } from './startup-log';

/** How many `master-before-*.sqlite` backups survive a successful migration. */
export const BACKUP_KEEP = 5;

const SIDE_SUFFIXES = ['-wal', '-shm', '-journal'] as const;
const BACKUP_NAME = /^master-before-.+-(\d{8}-\d{6})\.sqlite$/;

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

/** Names of old backups to delete: everything but the `keep` newest by embedded timestamp. */
export function selectBackupsToPrune(fileNames: readonly string[], keep: number): string[] {
  const backups = fileNames
    .map((name) => ({ name, stamp: BACKUP_NAME.exec(name)?.[1] }))
    .filter((b): b is { name: string; stamp: string } => b.stamp !== undefined)
    .sort((a, b) => (a.stamp === b.stamp ? a.name.localeCompare(b.name) : a.stamp.localeCompare(b.stamp)));
  return backups.slice(0, Math.max(0, backups.length - keep)).map((b) => b.name);
}

export type CopyFn = (from: string, to: string) => void;

export interface BackupInput {
  dbPath: string;
  appVersion: string;
  now: Date;
  logger: StartupLogger;
  appliedCount: number;
  pendingCount: number;
  /** Injectable for tests; defaults to fs.copyFileSync. */
  copy?: CopyFn;
}

/**
 * Copies the database (and any SQLite side files) to `<dataDir>/backups/` and verifies the
 * sizes. Returns the backup path, or null when no backup is needed. Throws (Uzbek message)
 * if the copy fails; the source is never written to.
 */
export function backupBeforeMigrating(input: BackupInput): string | null {
  const { dbPath, appVersion, now, logger } = input;
  const decision = shouldBackup({
    dbExists: existsSync(dbPath),
    appliedCount: input.appliedCount,
    pendingCount: input.pendingCount,
  });
  if (!decision.backup) {
    logger.info(`database backup not needed: ${decision.reason}`);
    return null;
  }

  const copy = input.copy ?? ((from, to) => copyFileSync(from, to));
  const dir = backupDirFor(dbPath);
  const target = join(dir, backupFileName(appVersion, now));
  const copied: string[] = [];
  try {
    mkdirSync(dir, { recursive: true });
    const pairs: Array<[string, string]> = [[dbPath, target]];
    for (const suffix of SIDE_SUFFIXES) {
      if (existsSync(dbPath + suffix)) pairs.push([dbPath + suffix, target + suffix]);
    }
    for (const [from, to] of pairs) {
      copied.push(to);
      copy(from, to);
      if (!existsSync(to)) throw new Error(`copy missing: ${to}`);
      const want = statSync(from).size;
      const got = statSync(to).size;
      if (want !== got) throw new Error(`size mismatch for ${basename(to)}: ${got} != ${want}`);
    }
  } catch (error) {
    for (const f of copied) {
      try {
        rmSync(f, { force: true });
      } catch {
        // best effort: a partial copy is only clutter
      }
    }
    const detail = error instanceof Error ? error.message : String(error);
    logger.error(`database backup failed: ${detail}`);
    throw new Error(
      `Ma'lumotlar bazasining zaxira nusxasini yaratib bo'lmadi (${detail}). ` +
        `Yangilanish to'xtatildi, ma'lumotlar bazasi o'zgartirilmadi.`,
    );
  }
  logger.info(`database backup saved: ${target} (${statSync(target).size} bytes)`);
  return target;
}

/** Deletes all but the `keep` newest backups (and their side files). Never throws. */
export function pruneBackups(backupDir: string, keep: number, logger: StartupLogger): void {
  try {
    const names = readdirSync(backupDir);
    for (const name of selectBackupsToPrune(names, keep)) {
      for (const f of [name, ...SIDE_SUFFIXES.map((s) => name + s)]) {
        rmSync(join(backupDir, f), { force: true });
      }
      logger.info(`old database backup removed: ${name}`);
    }
  } catch (error) {
    logger.error(`could not prune old database backups: ${error instanceof Error ? error.message : String(error)}`);
  }
}
