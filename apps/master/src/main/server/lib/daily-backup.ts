/**
 * The daily copy of the database.
 *
 * Until now the only backups were the ones made before a migration, so a till
 * that was never updated had none at all. Once per trading day the running app
 * writes a consistent copy (SQLite's VACUUM INTO) beside those backups, under a
 * name of its own so the migration backups' pruning never counts or deletes it.
 */

/** How many daily copies are kept. */
export const DAILY_BACKUP_KEEP = 14;
/** After a failed attempt the next one waits this long: the copy holds the one connection. */
export const DAILY_BACKUP_RETRY_MS = 30 * 60 * 1000;

const DAILY_NAME = /^master-kunlik-(\d{4}-\d{2}-\d{2})\.sqlite$/;

/** `master-kunlik-<trading day>.sqlite`. */
export function dailyBackupName(tradingDay: string): string {
  return `master-kunlik-${tradingDay}.sqlite`;
}

/** The trading day a file is the daily copy of, or null for any other file. */
export function dailyBackupDay(fileName: string): string | null {
  return DAILY_NAME.exec(fileName)?.[1] ?? null;
}

/**
 * Whether a copy should be made now: none exists for today's trading day, and
 * the last failed attempt, if any, is at least the retry wait behind us.
 */
export function dailyBackupDue(input: {
  today: string;
  existingNames: readonly string[];
  lastFailedAt: Date | null;
  now: Date;
}): boolean {
  if (input.existingNames.some((name) => dailyBackupDay(name) === input.today)) return false;
  if (input.lastFailedAt && input.now.getTime() - input.lastFailedAt.getTime() < DAILY_BACKUP_RETRY_MS) return false;
  return true;
}

/** Daily copies to delete: all but the `keep` newest days. Other files are never named. */
export function selectDailyToPrune(fileNames: readonly string[], keep: number = DAILY_BACKUP_KEEP): string[] {
  const daily = fileNames
    .filter((name) => dailyBackupDay(name) !== null)
    .sort((a, b) => (dailyBackupDay(a) ?? '').localeCompare(dailyBackupDay(b) ?? ''));
  return daily.slice(0, Math.max(0, daily.length - Math.max(0, keep)));
}
