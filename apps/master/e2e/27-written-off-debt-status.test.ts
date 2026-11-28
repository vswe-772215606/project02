/* eslint-disable @typescript-eslint/no-explicit-any */
// v0.1.x set a written-off debt that was later partly repaid back to PARTIAL. The new code
// shows it as WRITTEN_OFF, so its stored status must say so too, or the written-off filter
// misses it (final review, U6). Builds a database at the migration before
// 20261006100000_written_off_debt_status, plants old-shaped rows, then applies that migration.
import { execSync } from 'child_process';
import { mkdirSync, readdirSync, rmSync, writeFileSync } from 'fs';
import { join } from 'path';
import { PrismaClient } from '@prisma/client';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const APP = join(__dirname, '..');
const MIGRATIONS = join(APP, 'prisma', 'migrations');
const DATA = join(__dirname, '.data');
const DB = join(DATA, 't-written-off-status.db');
const URL = `file:${DB}`;
const TARGET = '20261006100000_written_off_debt_status';

const run = (file: string) =>
  execSync(`pnpm exec prisma db execute --url "${URL}" --file "${file}"`, { cwd: APP, stdio: 'pipe' });

const T = 1790000000000; // epoch ms, the way Prisma stores DateTime on SQLite
const debt = (id: string, status: string, original: number, remaining: number, writtenOff: boolean) =>
  `('${id}', 'o-${id}', 'Mijoz ${id}', ${original}, ${remaining}, ${T}, '${status}', ${writtenOff ? T + 1000 : 'NULL'}, 'u-owner', ${T})`;
const IDS = ['old-partial', 'old-paid', 'old-zero', 'plain-partial', 'written-off'];
const PLANT = `
INSERT INTO "User" ("id", "fullName", "role", "updatedAt") VALUES ('u-owner', 'Owner', 'OWNER', ${T});
INSERT INTO "Order" ("id", "orderType", "status", "waiterId", "subtotalSnapshot", "discountAmountSnapshot",
  "serviceChargeSnapshot", "totalSnapshot", "closedAt", "updatedAt") VALUES
${IDS.map((id) => `  ('o-${id}', 'TAKEAWAY', 'CLOSED', 'u-owner', 100000, 0, 0, 100000, ${T}, ${T})`).join(',\n')};
INSERT INTO "Debt" ("id", "orderId", "debtorName", "originalAmount", "remainingAmount", "openedAt", "status",
  "writtenOffAt", "createdById", "updatedAt") VALUES
  ${debt('old-partial', 'PARTIAL', 100000, 60000, true)},
  ${debt('old-paid', 'PAID', 100000, 0, true)},
  ${debt('old-zero', 'PARTIAL', 100000, 0, true)},
  ${debt('plain-partial', 'PARTIAL', 100000, 30000, false)},
  ${debt('written-off', 'WRITTEN_OFF', 100000, 100000, true)};
`;

let prisma: PrismaClient;
type Row = { id: string; status: string; originalAmount: string; remainingAmount: string };
let before: Row[];
const rows = async (): Promise<Row[]> =>
  (await prisma.debt.findMany({ orderBy: { id: 'asc' } })).map((d) => ({
    id: d.id, status: d.status, originalAmount: d.originalAmount.toString(), remainingAmount: d.remainingAmount.toString(),
  }));

beforeAll(async () => {
  mkdirSync(DATA, { recursive: true });
  rmSync(DB, { force: true });
  const dirs = readdirSync(MIGRATIONS, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name).sort();
  if (!dirs.includes(TARGET)) throw new Error(`${TARGET} migration not found`);
  for (const dir of dirs.slice(0, dirs.indexOf(TARGET))) run(join(MIGRATIONS, dir, 'migration.sql'));
  const plant = join(DATA, 'written-off-status-plant.sql');
  writeFileSync(plant, PLANT);
  run(plant);
  prisma = new PrismaClient({ datasources: { db: { url: URL } } });
  before = await rows();
  await prisma.$disconnect();
  run(join(MIGRATIONS, TARGET, 'migration.sql'));
  prisma = new PrismaClient({ datasources: { db: { url: URL } } });
  process.env.DATABASE_URL = URL;
});
afterAll(async () => {
  await prisma?.$disconnect();
  const { disconnectPrisma } = await import('../src/main/server/lib/prisma');
  await disconnectPrisma();
});

describe(`${TARGET}`, () => {
  it('relabels only a written-off PARTIAL debt with money still owed; no amount changes', async () => {
    const after = await rows();
    expect(after.map((r) => [r.id, r.status])).toEqual([
      ['old-paid', 'PAID'], // fully repaid after the write-off: left alone
      ['old-partial', 'WRITTEN_OFF'],
      ['old-zero', 'PARTIAL'], // nothing owed: the code shows it PAID; the migration only relabels written-off losses
      ['plain-partial', 'PARTIAL'], // never written off
      ['written-off', 'WRITTEN_OFF'],
    ]);
    expect(after.map(({ id, originalAmount, remainingAmount }) => ({ id, originalAmount, remainingAmount }))).toEqual(
      before.map(({ id, originalAmount, remainingAmount }) => ({ id, originalAmount, remainingAmount })),
    );
  });

  it('the written-off filter lists the old row; the PARTIAL filter no longer does', async () => {
    const { debtService } = await import('../src/main/server/services/debt.service');
    const off = await debtService.list({ status: 'WRITTEN_OFF' as any });
    expect(off.items.map((d: any) => [d.id, d.status, d.remainingAmount]).sort()).toEqual([
      ['old-partial', 'WRITTEN_OFF', '60000'],
      ['written-off', 'WRITTEN_OFF', '100000'],
    ]);
    const partial = await debtService.list({ status: 'PARTIAL' as any });
    expect(partial.items.map((d: any) => d.id).sort()).toEqual(['old-zero', 'plain-partial']);
  });

  it('runs twice without changing anything more', async () => {
    const once = await rows();
    run(join(MIGRATIONS, TARGET, 'migration.sql'));
    expect(await rows()).toEqual(once);
  });
});
