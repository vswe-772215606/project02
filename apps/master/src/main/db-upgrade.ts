import { closeSync, existsSync, fsyncSync, openSync, readFileSync, readSync, renameSync, rmSync, statSync, writeSync } from 'node:fs';
import { basename, dirname } from 'node:path';
import type { SqlJsStatic } from 'sql.js';
import type { StartupLogger } from './startup-log';

/**
 * The pieces of a start-up upgrade that can go wrong, and what each one leaves behind.
 * No electron, Prisma or sql.js runtime import here, so every function is unit-tested.
 */
export type UpgradeFailureKind = 'backup' | 'migrate' | 'unfinished-write' | 'replace';

const SHORT: Record<UpgradeFailureKind, string> = {
  backup: "Ma'lumotlar bazasining zaxira nusxasini yaratib bo'lmadi",
  migrate: "Ma'lumotlar bazasini yangilab bo'lmadi",
  'unfinished-write': "Ma'lumotlar bazasida tugallanmagan yozuv bor",
  replace: "Yangilangan ma'lumotlar bazasini saqlab bo'lmadi",
};

/** A start-up upgrade step failed; the live database file was left as it was. Message is Uzbek. */
export class UpgradeFailedError extends Error {
  constructor(
    readonly kind: UpgradeFailureKind,
    /** The technical cause, as the failing call reported it. */
    readonly detail: string,
    /** The pre-upgrade backup, when one exists. */
    public backupPath: string | null = null,
    /** Bytes of free disk the step needed, when known (disk full). */
    readonly neededBytes: number | null = null,
    message?: string,
  ) {
    super(message ?? `${SHORT[kind]} (${detail}). Ma'lumotlar bazasi o'zgartirilmadi.`);
    this.name = 'UpgradeFailedError';
  }
}

const errorText = (e: unknown): string => (e instanceof Error ? e.message : String(e));
const errorCode = (e: unknown): string | undefined =>
  typeof e === 'object' && e !== null && 'code' in e ? String((e as { code: unknown }).code) : undefined;

// ─── U1: the migrated database replaces the old one atomically ───────────

export const MIGRATING_SUFFIX = '.migrating';
export const migratingPathFor = (dbPath: string): string => dbPath + MIGRATING_SUFFIX;

/** A `master.sqlite.migrating` left by a crash is never a database: delete it before anything else. */
export function removeStaleMigratingFile(dbPath: string, logger: StartupLogger): void {
  const temp = migratingPathFor(dbPath);
  if (!existsSync(temp)) return;
  rmSync(temp, { force: true });
  logger.info(`leftover ${basename(temp)} from an earlier run removed`);
}

export interface ReplaceIo {
  /** Writes all of `data` to `path` and flushes it to disk (fsync). */
  writeFile: (path: string, data: Uint8Array) => void;
  rename: (from: string, to: string) => void;
  /** Flushes a directory entry (makes the rename durable). */
  fsyncDir: (dir: string) => void;
}

function writeAndFlush(path: string, data: Uint8Array): void {
  const fd = openSync(path, 'w');
  try {
    let off = 0;
    while (off < data.length) off += writeSync(fd, data, off, data.length - off);
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
}

function fsyncDirectory(dir: string): void {
  const fd = openSync(dir, 'r');
  try {
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
}

const defaultIo: ReplaceIo = { writeFile: writeAndFlush, rename: renameSync, fsyncDir: fsyncDirectory };

/** Codes Windows answers a rename over a file something (antivirus, indexer) holds open. */
const RETRY_RENAME = new Set(['EPERM', 'EBUSY', 'EACCES']);
/** Codes a platform answers a directory fsync it does not support (Windows: EISDIR / EPERM). */
const DIR_FSYNC_UNSUPPORTED = new Set(['EPERM', 'EISDIR', 'EINVAL', 'EACCES', 'EBADF']);

function sleepSync(ms: number): void {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

/**
 * Writes `data` to `<dbPath>.migrating` beside the database, flushes it, checks its size, runs
 * `verify` on it (integrity_check, migration ids), and only then renames it over `dbPath`. Any
 * failure before the rename leaves `dbPath` byte-identical, removes the temp file and throws an
 * UpgradeFailedError of kind 'replace'. A rename Windows refuses (EPERM/EBUSY/EACCES) is retried
 * `retries` times, `retryDelayMs` apart. The directory fsync after the rename is best effort.
 */
export function replaceDatabaseAtomically(input: {
  dbPath: string;
  data: Uint8Array;
  verify: (tempPath: string) => void;
  logger: StartupLogger;
  io?: Partial<ReplaceIo>;
  retries?: number;
  retryDelayMs?: number;
}): void {
  const { dbPath, data, logger } = input;
  const io: ReplaceIo = { ...defaultIo, ...input.io };
  const temp = migratingPathFor(dbPath);
  const attempts = input.retries ?? 8;
  const delay = input.retryDelayMs ?? 250;

  try {
    rmSync(temp, { force: true });
    io.writeFile(temp, data);
    const size = statSync(temp).size;
    if (size !== data.length) throw new Error(`written size ${size} != ${data.length} bytes`);
    input.verify(temp);
    for (let attempt = 1; ; attempt++) {
      try {
        io.rename(temp, dbPath);
        break;
      } catch (error) {
        const code = errorCode(error);
        if (attempt >= attempts || code === undefined || !RETRY_RENAME.has(code)) throw error;
        logger.error(`database rename refused (${code}), attempt ${attempt}/${attempts}; retrying`);
        sleepSync(delay);
      }
    }
  } catch (error) {
    try {
      rmSync(temp, { force: true });
    } catch {
      // best effort: the next start removes it
    }
    const detail = errorText(error);
    logger.error(`migrated database not saved, original left as it was: ${detail}`);
    throw new UpgradeFailedError('replace', detail, null, errorCode(error) === 'ENOSPC' ? data.length : null);
  }

  try {
    io.fsyncDir(dirname(dbPath));
  } catch (error) {
    const code = errorCode(error);
    if (code === undefined || !DIR_FSYNC_UNSUPPORTED.has(code)) {
      logger.error(`directory fsync after the rename failed (file already in place): ${errorText(error)}`);
    }
  }
  logger.info(`database written to disk (${data.length} bytes, via ${basename(temp)})`);
}

/** Opens `path` with sql.js: `PRAGMA integrity_check` must say ok and `_app_migrations` must hold `ids`. */
export function verifyMigratedFile(SQL: SqlJsStatic, path: string, ids: readonly string[]): void {
  const db = new SQL.Database(new Uint8Array(readFileSync(path)));
  try {
    const check = db.exec('PRAGMA integrity_check')[0]?.values.map((r) => String(r[0])) ?? [];
    if (check.length !== 1 || check[0] !== 'ok') {
      throw new Error(`integrity_check: ${check.slice(0, 3).join('; ') || 'no result'}`);
    }
    if (ids.length > 0) {
      const present = new Set(
        (db.exec('SELECT id FROM _app_migrations')[0]?.values ?? []).map((r) => String(r[0])),
      );
      const missing = ids.filter((id) => !present.has(id));
      if (missing.length > 0) throw new Error(`_app_migrations is missing ${missing.join(', ')}`);
    }
  } finally {
    db.close();
  }
}

// ─── U2: an unfinished write is recovered before the database is migrated ─

/** Sizes of the SQLite side files beside the database; null when the file is absent. */
export type SideFileSizes = { journal: number | null; wal: number | null };

export function sideFileSizes(dbPath: string): SideFileSizes {
  const size = (p: string): number | null => (existsSync(p) ? statSync(p).size : null);
  return { journal: size(dbPath + '-journal'), wal: size(dbPath + '-wal') };
}

/**
 * True when a non-empty `-journal` starts with a zero byte. SQLite writes the journal's magic
 * number only after its pages are on disk, and touches the database only after that, so a power
 * cut before that point leaves a journal SQLite itself calls not hot: it ignores the file, leaves
 * it there, and reuses and deletes it on the next write. The same first-byte test as SQLite's.
 */
export function isColdJournal(dbPath: string): boolean {
  const path = dbPath + '-journal';
  if (!existsSync(path)) return false;
  const fd = openSync(path, 'r');
  try {
    const first = new Uint8Array(1);
    return readSync(fd, first, 0, 1, 0) === 1 && first[0] === 0;
  } finally {
    closeSync(fd);
  }
}

const pendingSideFiles = (s: SideFileSizes): string[] => [
  ...((s.journal ?? 0) > 0 ? [`-journal (${s.journal} bytes)`] : []),
  ...((s.wal ?? 0) > 0 ? [`-wal (${s.wal} bytes)`] : []),
];

export type UnfinishedWriteDecision =
  | { action: 'migrate' }
  | { action: 'recover' }
  | { action: 'refuse'; reason: string };

/**
 * sql.js reads only the main file; a non-empty rollback journal or WAL beside it is a write the
 * old app did not finish, which real SQLite would replay onto the migrated file. So: no such file
 * → migrate; one exists and no recovery was tried → recover (with real SQLite); recovery failed,
 * or a side file is still not empty after it → refuse to migrate. One exception: a journal that
 * is cold (`isColdJournal`) after a successful recovery holds nothing to roll back.
 */
export function unfinishedWriteDecision(
  before: SideFileSizes,
  recovery?: { ok: boolean; error?: string; after: SideFileSizes; coldJournal?: boolean },
): UnfinishedWriteDecision {
  if (pendingSideFiles(before).length === 0) return { action: 'migrate' };
  if (!recovery) return { action: 'recover' };
  if (!recovery.ok) return { action: 'refuse', reason: `recovery failed: ${recovery.error ?? 'unknown error'}` };
  const left = pendingSideFiles(recovery.coldJournal ? { ...recovery.after, journal: null } : recovery.after);
  if (left.length > 0) return { action: 'refuse', reason: `still present after recovery: ${left.join(', ')}` };
  return { action: 'migrate' };
}

// ─── U5: what the owner reads when start-up fails ─────────────────────────

const ASK = 'Dasturchiga shu oynani suratga olib yuboring.';

const HEAD: Record<UpgradeFailureKind, string> = {
  backup: "Ma'lumotlar bazasining zaxira nusxasini yaratib bo'lmadi. Yangilanish to'xtatildi, ma'lumotlaringiz o'zgarmagan.",
  migrate: "Ma'lumotlar bazasini yangilab bo'lmadi. Ma'lumotlaringiz o'zgarmagan.",
  'unfinished-write':
    "Ma'lumotlar bazasida tugallanmagan yozuv bor: dastur oldin to'satdan yopilgan. " +
    "Uni tiklab bo'lmadi, shuning uchun yangilanish o'tkazilmadi.",
  replace: "Yangilangan ma'lumotlar bazasini saqlab bo'lmadi. Ma'lumotlaringiz o'zgarmagan.",
};

const MB = 1024 * 1024;

/**
 * The error box shown when start-up fails: title and body in Uzbek, built from the failure
 * kind and the backup path; the technical cause is always the last line.
 */
export function startupFailureDialog(error: unknown, logPath: string): { title: string; body: string } {
  const title = 'Dastur ishga tushmadi';
  if (!(error instanceof UpgradeFailedError)) {
    return {
      title,
      body: ["Dasturni ishga tushirib bo'lmadi.", ASK, `Jurnal: ${logPath}`, errorText(error)].join('\n'),
    };
  }
  const lines = [HEAD[error.kind]];
  if (error.kind !== 'backup') {
    lines.push(`Zaxira nusxa: ${error.backupPath ?? "olinmagan (yangi ma'lumotlar bazasi)"}`);
  }
  if (error.neededBytes !== null) {
    lines.push(`Diskda joy yetarli emas: kamida ${Math.ceil(error.neededBytes / MB)} MB bo'sh joy kerak.`);
  }
  lines.push(ASK, error.detail);
  return { title, body: lines.join('\n') };
}
