/**
 * What to do when the till starts and its database file is not there.
 *
 * A first start has no database and must make one. But the same code ran when
 * the file had been lost — deleted, a failed disk, a restored profile — and it
 * quietly seeded an empty till with the default logins, as if months of sales
 * had never existed. A marker written beside the database after every good
 * start, and the backups folder, tell the two cases apart.
 */
export const DATABASE_MARKER = 'master.sqlite.created';

export type BackupFile = { name: string; mtimeMs: number; bytes: number };

export type MissingDatabaseDecision =
  /** The database is there, or this really is a first start. */
  | { action: 'proceed' }
  /** There was a database here before. `newest` is the backup to offer, when there is one. */
  | { action: 'ask'; newest: BackupFile | null };

/** Complete copies only: the daily ones and the ones made before a migration. Never a `.partial`. */
const BACKUP_NAME = /^master-(kunlik|before)-.+\.sqlite$/;

export function restorableBackups(files: readonly BackupFile[]): BackupFile[] {
  return files
    .filter((f) => BACKUP_NAME.test(f.name) && f.bytes > 0)
    .sort((a, b) => b.mtimeMs - a.mtimeMs);
}

export function missingDatabaseDecision(input: {
  databaseExists: boolean;
  markerExists: boolean;
  backups: readonly BackupFile[];
}): MissingDatabaseDecision {
  if (input.databaseExists) return { action: 'proceed' };
  const backups = restorableBackups(input.backups);
  if (!input.markerExists && backups.length === 0) return { action: 'proceed' };
  return { action: 'ask', newest: backups[0] ?? null };
}

export type MissingDatabaseChoice = 'restore' | 'empty' | 'quit';

export type MissingDatabasePrompt = {
  title: string;
  message: string;
  detail: string;
  buttons: string[];
  /** What each button means, in the order of `buttons`. */
  choices: MissingDatabaseChoice[];
  /** Enter and Esc: never the empty till. */
  defaultIndex: number;
  cancelIndex: number;
};

function tashkent(ms: number): string {
  return new Intl.DateTimeFormat('ru-RU', {
    timeZone: 'Asia/Tashkent', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit',
  }).format(new Date(ms)).replace(',', '');
}

export function missingDatabasePrompt(newest: BackupFile | null): MissingDatabasePrompt {
  const title = "Ma'lumotlar bazasi topilmadi";
  const message = "Bu kompyuterda avval ishlagan ma'lumotlar bazasi (master.sqlite) yo'q.";
  if (newest) {
    return {
      title,
      message,
      detail:
        `Oxirgi zaxira nusxa: ${newest.name} (${tashkent(newest.mtimeMs)}).\n`
        + "Tiklansa, shu vaqtdan keyin kiritilgan buyurtma va to'lovlar bo'lmaydi.\n"
        + "Bo'sh baza bilan boshlansa, eski savdo, qarz va chiqimlar ko'rinmaydi.",
      buttons: ['Zaxiradan tiklash', 'Chiqish', "Bo'sh baza bilan boshlash"],
      choices: ['restore', 'quit', 'empty'],
      defaultIndex: 0,
      cancelIndex: 1,
    };
  }
  return {
    title,
    message,
    detail:
      "Zaxira nusxa ham topilmadi. Bo'sh baza bilan boshlansa, eski savdo, qarz va chiqimlar ko'rinmaydi.\n"
      + "Avval dasturchiga murojaat qiling: baza boshqa joyda saqlangan bo'lishi mumkin.",
    buttons: ['Chiqish', "Bo'sh baza bilan boshlash"],
    choices: ['quit', 'empty'],
    defaultIndex: 0,
    cancelIndex: 0,
  };
}

/** Thrown when the operator chooses "Chiqish": the app quits with no second error box. */
export class StartupDeclinedError extends Error {
  constructor() {
    super("Ma'lumotlar bazasi topilmadi; operator dasturni yopdi");
    this.name = 'StartupDeclinedError';
  }
}
