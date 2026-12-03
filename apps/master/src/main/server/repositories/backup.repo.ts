import { getPrisma } from '../lib/prisma';

export const backupRepo = {
  /**
   * A consistent copy of the whole database at `targetPath` (SQLite's VACUUM
   * INTO). The file must not exist yet. Not to be called inside a transaction:
   * SQLite refuses VACUUM there. The statement takes no parameters, so the path
   * is written in as a quoted SQL string.
   */
  async vacuumInto(targetPath: string): Promise<void> {
    await getPrisma().$executeRawUnsafe(`VACUUM INTO '${targetPath.replace(/'/g, "''")}'`);
  },
};
