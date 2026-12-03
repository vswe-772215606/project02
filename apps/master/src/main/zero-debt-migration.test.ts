import { existsSync, readdirSync, readFileSync } from 'fs';
import { createRequire } from 'module';
import { dirname, join } from 'path';
import initSqlJs from 'sql.js';
import { describe, expect, it } from 'vitest';

const localRequire = createRequire(__filename);
const MIGRATIONS = join(__dirname, '..', '..', 'prisma', 'migrations');
const TARGET = '20261203100000_close_zero_debts';
const T = 1786797962377; // epoch ms, the way Prisma stores DateTime on SQLite

const debt = (id: string, status: string, original: number, remaining: number) =>
  `('${id}', 'o-${id}', 'Mijoz ${id}', ${original}, ${remaining}, ${T}, '${status}', 'u-owner', ${T})`;
const IDS = ['zero-open', 'real-open', 'real-partial', 'real-paid'];

describe('the migration that closes 0 so\'m debts, run in sql.js as the till runs it', () => {
  it('closes only a debt opened for nothing, on the day it was opened, and changes no amount', async () => {
    const SQL = await initSqlJs({ locateFile: (f: string) => join(dirname(localRequire.resolve('sql.js')), f) });
    const ids = readdirSync(MIGRATIONS, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name).sort();
    expect(ids).toContain(TARGET);
    const db = new SQL.Database();
    try {
      for (const id of ids.slice(0, ids.indexOf(TARGET))) {
        const file = join(MIGRATIONS, id, 'migration.sql');
        if (existsSync(file)) db.exec(readFileSync(file, 'utf8'));
      }
      db.exec(`
        INSERT INTO "User" ("id", "fullName", "role", "updatedAt") VALUES ('u-owner', 'Owner', 'OWNER', ${T});
        INSERT INTO "Order" ("id", "orderType", "status", "waiterId", "subtotalSnapshot", "discountAmountSnapshot",
          "serviceChargeSnapshot", "totalSnapshot", "closedAt", "updatedAt") VALUES
          ${IDS.map((id) => `('o-${id}', 'TAKEAWAY', 'CLOSED', 'u-owner', 100000, 0, 0, 100000, ${T}, ${T})`).join(',\n')};
        INSERT INTO "Debt" ("id", "orderId", "debtorName", "originalAmount", "remainingAmount", "openedAt", "status",
          "createdById", "updatedAt") VALUES
          ${debt('zero-open', 'OPEN', 0, 0)},
          ${debt('real-open', 'OPEN', 45000, 45000)},
          ${debt('real-partial', 'PARTIAL', 45000, 20000)},
          ${debt('real-paid', 'PAID', 45000, 0)};
      `);

      db.exec(readFileSync(join(MIGRATIONS, TARGET, 'migration.sql'), 'utf8'));
      // And again: a migration that ran twice must change nothing more.
      db.exec(readFileSync(join(MIGRATIONS, TARGET, 'migration.sql'), 'utf8'));

      const rows = db.exec(
        `SELECT "id", "status", "originalAmount", "remainingAmount", "closedAt" FROM "Debt" ORDER BY "id"`,
      )[0]?.values;
      expect(rows).toEqual([
        ['real-open', 'OPEN', 45000, 45000, null],
        ['real-paid', 'PAID', 45000, 0, null],
        ['real-partial', 'PARTIAL', 45000, 20000, null],
        ['zero-open', 'PAID', 0, 0, T],
      ]);
    } finally {
      db.close();
    }
  });
});
