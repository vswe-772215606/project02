/* eslint-disable @typescript-eslint/no-explicit-any */
// A till that used discount presets keeps what its bills said (money rules D3).
// Builds a database at the migration before drop_discount_presets, plants a
// preset and the bills that used it, then applies that one migration.
// Every INSERT names its columns, so a column a later-sorting-earlier migration
// adds with a default (P1's OrderLine.countedQty) is filled by that default.
import { execSync } from 'child_process';
import { mkdirSync, readdirSync, rmSync, writeFileSync } from 'fs';
import { join } from 'path';
import { PrismaClient } from '@prisma/client';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const APP = join(__dirname, '..');
const MIGRATIONS = join(APP, 'prisma', 'migrations');
const DATA = join(__dirname, '.data');
const DB = join(DATA, 't-discount-history.db');
const URL = `file:${DB}`;

const run = (file: string) =>
  execSync(`pnpm exec prisma db execute --url "${URL}" --file "${file}"`, { cwd: APP, stdio: 'pipe' });

const PLANT = `
INSERT INTO "User" ("id", "fullName", "role", "updatedAt") VALUES ('u-owner', 'Owner', 'OWNER', CURRENT_TIMESTAMP);
INSERT INTO "Discount" ("id", "name", "value", "isActive", "createdById", "updatedAt")
  VALUES ('d-vip', 'Doimiy mijoz chegirmasi', 10000, 1, 'u-owner', CURRENT_TIMESTAMP);
INSERT INTO "Order" ("id", "orderType", "status", "waiterId", "subtotalSnapshot", "discountAmountSnapshot",
  "serviceChargeSnapshot", "totalSnapshot", "appliedDiscountId", "discountReason", "closedAt", "updatedAt") VALUES
  ('o-preset', 'TAKEAWAY', 'CLOSED', 'u-owner', 90000, 10000, 0, 80000, 'd-vip', NULL, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  ('o-typed', 'TAKEAWAY', 'CLOSED', 'u-owner', 45000, 5000, 0, 40000, NULL, NULL, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  ('o-both', 'TAKEAWAY', 'CLOSED', 'u-owner', 45000, 5000, 0, 40000, 'd-vip', 'Tug''ilgan kun', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP);
INSERT INTO "Setting" ("key", "value", "updatedAt") VALUES
  ('max_discount_amount', '100000', CURRENT_TIMESTAMP), ('alert_discount_threshold', '50000', CURRENT_TIMESTAMP);
INSERT INTO "AuditLog" ("id", "userId", "action", "entityType", "entityId", "metadata")
  VALUES ('a-1', 'u-owner', 'DISCOUNT_CREATED', 'Discount', 'd-vip', '{"name":"Doimiy mijoz chegirmasi","value":10000}');
INSERT INTO "Category" ("id", "name", "updatedAt") VALUES ('c-1', 'Taomlar', CURRENT_TIMESTAMP);
INSERT INTO "MenuItem" ("id", "categoryId", "name", "price", "updatedAt") VALUES ('m-osh', 'c-1', 'Osh', 45000, CURRENT_TIMESTAMP);
INSERT INTO "OrderLine" ("id", "orderId", "menuItemId", "nameSnapshot", "unitPriceSnapshot", "quantity", "updatedAt") VALUES
  ('l-both', 'o-both', 'm-osh', 'Osh', 45000, 1, CURRENT_TIMESTAMP),
  ('l-preset', 'o-preset', 'm-osh', 'Osh', 45000, 2, CURRENT_TIMESTAMP),
  ('l-typed', 'o-typed', 'm-osh', 'Osh', 45000, 1, CURRENT_TIMESTAMP);
`;

let prisma: PrismaClient;

beforeAll(() => {
  mkdirSync(DATA, { recursive: true });
  rmSync(DB, { force: true });
  const dirs = readdirSync(MIGRATIONS, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name)
    .sort();
  const drop = dirs.find((d) => d.endsWith('_drop_discount_presets'));
  if (!drop) throw new Error('drop_discount_presets migration not found');
  for (const dir of dirs.slice(0, dirs.indexOf(drop))) run(join(MIGRATIONS, dir, 'migration.sql'));
  const plant = join(DATA, 'discount-history-plant.sql');
  writeFileSync(plant, PLANT);
  run(plant);
  run(join(MIGRATIONS, drop, 'migration.sql'));
  prisma = new PrismaClient({ datasources: { db: { url: URL } } });
});
afterAll(async () => {
  await prisma?.$disconnect();
});

describe('Bills from before 2026-10-02 (drop_discount_presets)', () => {
  it("a bill closed against a preset keeps the preset's name as its reason, and its amounts", async () => {
    const rows = await prisma.order.findMany({ orderBy: { id: 'asc' } });
    expect(rows.map((o) => [o.id, o.discountReason, Number(o.discountAmountSnapshot), Number(o.totalSnapshot)])).toEqual([
      ['o-both', "Tug'ilgan kun", 5000, 40000],
      ['o-preset', 'Doimiy mijoz chegirmasi', 10000, 80000],
      ['o-typed', null, 5000, 40000],
    ]);
  });

  it('the presets, the link and Maksimal are gone; the Order indexes, its lines and the audit trail stay', async () => {
    const tables = await prisma.$queryRawUnsafe<Array<{ name: string }>>(
      `SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'Discount'`,
    );
    const columns = await prisma.$queryRawUnsafe<Array<{ name: string }>>(`PRAGMA table_info("Order")`);
    const indexes = await prisma.$queryRawUnsafe<Array<{ name: string }>>(
      `SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'Order' AND name NOT LIKE 'sqlite_%' ORDER BY name`,
    );
    const settings = await prisma.setting.findMany({ orderBy: { key: 'asc' } });
    const audit = await prisma.auditLog.findMany({ where: { action: 'DISCOUNT_CREATED' } });
    // Raw, so the check does not depend on which OrderLine columns this build's client knows.
    // OrderLine cascades on Order: the rebuild drops "Order" with foreign keys off, and a line
    // lost here means that PRAGMA did not take effect.
    const lines = await prisma.$queryRawUnsafe<Array<{ id: string; orderId: string }>>(
      `SELECT "id", "orderId" FROM "OrderLine" ORDER BY "id"`,
    );
    const broken = await prisma.$queryRawUnsafe<unknown[]>(`PRAGMA foreign_key_check`);
    expect({
      discountTable: tables.length,
      link: columns.some((c) => c.name === 'appliedDiscountId'),
      indexes: indexes.map((i) => i.name),
      settings: settings.map((s) => s.key),
      audit: (audit[0]?.metadata as any)?.name,
      lines: lines.map((l) => `${l.id}:${l.orderId}`),
      broken: broken.length,
    }).toEqual({
      discountTable: 0,
      link: false,
      indexes: ['Order_closedAt_idx', 'Order_createdAt_idx', 'Order_sentAt_idx', 'Order_status_idx', 'Order_tableId_idx', 'Order_waiterId_idx'],
      settings: ['alert_discount_threshold'],
      audit: 'Doimiy mijoz chegirmasi',
      lines: ['l-both:o-both', 'l-preset:o-preset', 'l-typed:o-typed'],
      broken: 0,
    });
  });
});
