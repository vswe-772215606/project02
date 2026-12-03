import { existsSync, mkdirSync, readdirSync, renameSync, rmSync, statSync } from 'fs';
import { join } from 'path';
import { dailyBackupDue, dailyBackupName, selectDailyToPrune } from '../lib/daily-backup';
import { tradingDayOf } from '../lib/time';
import { backupRepo } from '../repositories/backup.repo';

let backupDir: string | null = null;
let lastFailedAt: Date | null = null;
let running = false;

export type DailyBackupResult =
  | { made: true; path: string; bytes: number }
  | { made: false; reason: 'not-configured' | 'not-due' | 'running' | 'failed' };

export const backupService = {
  /** The folder daily copies go to. Unset (dev, tests, headless) means no copies. */
  configure(dir: string | null): void {
    backupDir = dir;
    lastFailedAt = null;
  },

  /**
   * Makes today's copy when there is none yet. Called from the scheduler's
   * minute tick, so it must be cheap when nothing is due and must never throw.
   * The copy is written under a temporary name and renamed when complete: a
   * file with a daily name is always a whole database.
   */
  async runDailyBackup(now: Date = new Date()): Promise<DailyBackupResult> {
    const dir = backupDir;
    if (!dir) return { made: false, reason: 'not-configured' };
    if (running) return { made: false, reason: 'running' };
    running = true;
    try {
      mkdirSync(dir, { recursive: true });
      const today = tradingDayOf(now);
      if (!dailyBackupDue({ today, existingNames: readdirSync(dir), lastFailedAt, now })) {
        return { made: false, reason: 'not-due' };
      }

      const target = join(dir, dailyBackupName(today));
      const partial = `${target}.partial`;
      if (existsSync(partial)) rmSync(partial, { force: true });
      await backupRepo.vacuumInto(partial);
      renameSync(partial, target);
      lastFailedAt = null;

      for (const old of selectDailyToPrune(readdirSync(dir))) {
        try {
          rmSync(join(dir, old), { force: true });
        } catch (error) {
          console.error(`[backup] old daily copy ${old} not removed:`, error);
        }
      }

      const bytes = statSync(target).size;
      console.log(`[backup] daily copy made: ${target} (${bytes} bytes)`);
      return { made: true, path: target, bytes };
    } catch (error) {
      lastFailedAt = now;
      console.error('[backup] daily copy failed:', error);
      return { made: false, reason: 'failed' };
    } finally {
      running = false;
    }
  },
};
