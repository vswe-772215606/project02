import { describe, expect, it } from 'vitest';
import { dailyBackupDay, dailyBackupDue, dailyBackupName, selectDailyToPrune } from './daily-backup';

const NOW = new Date('2026-12-02T10:00:00.000Z');

describe('daily database copy', () => {
  it('is named for its trading day', () => {
    expect(dailyBackupName('2026-12-02')).toBe('master-kunlik-2026-12-02.sqlite');
    expect(dailyBackupDay('master-kunlik-2026-12-02.sqlite')).toBe('2026-12-02');
  });

  it("does not take a migration backup, a half-written copy or the database itself for one", () => {
    expect([
      'master-before-0.2.0-20261202-101500.sqlite',
      'master-kunlik-2026-12-02.sqlite.partial',
      'master.sqlite',
      'master-kunlik-2026-12-02.sqlite-wal',
    ].map(dailyBackupDay)).toEqual([null, null, null, null]);
  });

  it('is due when today has no copy, whatever older days have', () => {
    expect(dailyBackupDue({ today: '2026-12-02', existingNames: ['master-kunlik-2026-12-01.sqlite'], lastFailedAt: null, now: NOW })).toBe(true);
    expect(dailyBackupDue({ today: '2026-12-02', existingNames: [], lastFailedAt: null, now: NOW })).toBe(true);
  });

  it('is not due once today has its copy', () => {
    expect(dailyBackupDue({ today: '2026-12-02', existingNames: ['master-kunlik-2026-12-02.sqlite'], lastFailedAt: null, now: NOW })).toBe(false);
  });

  it('waits half an hour after a failed attempt, then tries again', () => {
    const due = (minutesAgo: number) => dailyBackupDue({
      today: '2026-12-02',
      existingNames: [],
      lastFailedAt: new Date(NOW.getTime() - minutesAgo * 60_000),
      now: NOW,
    });
    expect([due(1), due(29), due(30), due(600)]).toEqual([false, false, true, true]);
  });

  it('prunes the oldest days beyond the number kept and never names another file', () => {
    const names = [
      'master-kunlik-2026-12-01.sqlite',
      'master-before-0.2.0-20261202-101500.sqlite',
      'master-kunlik-2026-11-29.sqlite',
      'master-kunlik-2026-12-02.sqlite',
      'master-kunlik-2026-11-30.sqlite',
      'notes.txt',
    ];
    expect(selectDailyToPrune(names, 2)).toEqual(['master-kunlik-2026-11-29.sqlite', 'master-kunlik-2026-11-30.sqlite']);
    expect(selectDailyToPrune(names, 14)).toEqual([]);
    expect(selectDailyToPrune(names, 0).length).toBe(4);
  });
});
