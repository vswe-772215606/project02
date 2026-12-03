import { staleDraftCutoff } from './stale-draft';
import { orderRepo } from '../repositories/order.repo';
import { backupService } from '../services/backup.service';
import { financeReportService } from '../services/finance-report.service';
import { orderService } from '../services/order.service';

let draftCleanupInterval: NodeJS.Timeout | null = null;
let financeInterval: NodeJS.Timeout | null = null;

export async function runDraftCleanup(): Promise<void> {
  try {
    const cutoff = staleDraftCutoff(new Date());
    const staleIds = await orderRepo.listStaleDraftIds(cutoff);
    let canceled = 0;
    for (const id of staleIds) {
      // One draft that cannot be cancelled must not stop the rest. Its
      // transaction rolled back, so it is still a draft and the next run tries
      // it again.
      try {
        if (await orderService.cancelStaleDraft(id)) canceled += 1;
      } catch (err) {
        console.error(`[scheduler] stale draft ${id} not cancelled:`, err);
      }
    }
    if (canceled > 0) {
      console.log(`[scheduler] cancelled ${canceled} stale drafts`);
    }
  } catch (err) {
    console.error('[scheduler] draft cleanup failed:', err);
  }
}

/**
 * `backupDir`: where the daily copy of the database goes (services/backup.service.ts).
 * Only the packaged app passes it; without it no copy is made.
 */
export function startScheduler(options: { backupDir?: string } = {}): void {
  if (draftCleanupInterval || financeInterval) return;
  backupService.configure(options.backupDir ?? null);
  // runDailyBackup never throws; it is a no-op until a new trading day has no copy.
  void backupService.runDailyBackup();
  // Run cleanup once on boot, then every 6 hours
  void runDraftCleanup();
  draftCleanupInterval = setInterval(() => void runDraftCleanup(), 6 * 60 * 60 * 1000);

  void financeReportService.runOwnerDayReports().catch((error) => {
    console.error('[scheduler] owner day report failed:', error);
  });
  void financeReportService.runScheduledMonthlyTelegram().catch((error) => {
    console.error('[scheduler] monthly report send failed:', error);
  });
  financeInterval = setInterval(() => {
    void financeReportService.runOwnerDayReports().catch((error) => {
      console.error('[scheduler] owner day report failed:', error);
    });
    void financeReportService.runScheduledMonthlyTelegram().catch((error) => {
      console.error('[scheduler] monthly report send failed:', error);
    });
    void backupService.runDailyBackup();
  }, 60 * 1000);
}

export function stopScheduler(): void {
  if (draftCleanupInterval) {
    clearInterval(draftCleanupInterval);
    draftCleanupInterval = null;
  }
  if (financeInterval) {
    clearInterval(financeInterval);
    financeInterval = null;
  }
}
