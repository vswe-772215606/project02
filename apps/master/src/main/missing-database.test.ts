import { describe, expect, it } from 'vitest';
import { missingDatabaseDecision, missingDatabasePrompt, restorableBackups } from './missing-database';

const T = Date.UTC(2026, 11, 3, 4, 0, 0);
const daily = { name: 'master-kunlik-2026-12-02.sqlite', mtimeMs: T, bytes: 50_000_000 };
const beforeUpgrade = { name: 'master-before-0.2.0-20261120-101500.sqlite', mtimeMs: T - 86_400_000, bytes: 49_000_000 };

describe('a start with no database file', () => {
  it('goes ahead when the database is there', () => {
    expect(missingDatabaseDecision({ databaseExists: true, markerExists: true, backups: [daily] })).toEqual({ action: 'proceed' });
  });

  it('is a first start when nothing says a database was ever here', () => {
    expect(missingDatabaseDecision({ databaseExists: false, markerExists: false, backups: [] })).toEqual({ action: 'proceed' });
  });

  it('stops and asks when the marker says a database was here', () => {
    expect(missingDatabaseDecision({ databaseExists: false, markerExists: true, backups: [] })).toEqual({ action: 'ask', newest: null });
  });

  it('stops and asks when only backups are left, and offers the newest', () => {
    expect(missingDatabaseDecision({ databaseExists: false, markerExists: false, backups: [beforeUpgrade, daily] }))
      .toEqual({ action: 'ask', newest: daily });
  });

  it('never offers an unfinished or empty copy', () => {
    const files = [
      { name: 'master-kunlik-2026-12-03.sqlite.partial', mtimeMs: T + 1, bytes: 10 },
      { name: 'master-kunlik-2026-12-03.sqlite', mtimeMs: T + 2, bytes: 0 },
      { name: 'notes.txt', mtimeMs: T + 3, bytes: 5 },
      beforeUpgrade,
    ];
    expect(restorableBackups(files)).toEqual([beforeUpgrade]);
  });
});

describe('the question it asks', () => {
  it('offers the backup first, and Esc quits rather than starting empty', () => {
    const prompt = missingDatabasePrompt(daily);
    expect(prompt.choices[prompt.defaultIndex]).toBe('restore');
    expect(prompt.choices[prompt.cancelIndex]).toBe('quit');
    expect(prompt.detail).toContain('master-kunlik-2026-12-02.sqlite (03.12.2026 09:00)');
    expect(prompt.buttons).toHaveLength(prompt.choices.length);
  });

  it('with no backup, both Enter and Esc quit', () => {
    const prompt = missingDatabasePrompt(null);
    expect(prompt.choices).toEqual(['quit', 'empty']);
    expect(prompt.choices[prompt.defaultIndex]).toBe('quit');
    expect(prompt.choices[prompt.cancelIndex]).toBe('quit');
  });
});
