/*
  Drops the discount presets (money rules D3): the Discount table, Order.appliedDiscountId
  and the max_discount_amount setting. A discount is now typed on the ticket, uncapped, and
  carries its own reason.

  A bill closed against a preset gets the preset's name as its discountReason, unless it
  already has a reason, so nothing a screen or a report could show is lost. Amounts are not
  touched. DISCOUNT_* audit rows keep their own copy of the name.
*/

UPDATE "Order"
SET "discountReason" = (SELECT "name" FROM "Discount" WHERE "Discount"."id" = "Order"."appliedDiscountId")
WHERE "appliedDiscountId" IS NOT NULL AND "discountReason" IS NULL;

DELETE FROM "Setting" WHERE "key" = 'max_discount_amount';

-- RedefineTables
PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;
CREATE TABLE "new_Order" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "orderType" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "tableId" TEXT,
    "waiterId" TEXT NOT NULL,
    "subtotalSnapshot" DECIMAL,
    "discountAmountSnapshot" DECIMAL,
    "discountReason" TEXT,
    "serviceChargeSnapshot" DECIMAL,
    "serviceChargeWaived" BOOLEAN NOT NULL DEFAULT false,
    "totalSnapshot" DECIMAL,
    "sentAt" DATETIME,
    "approvedAt" DATETIME,
    "approvedById" TEXT,
    "closedAt" DATETIME,
    "canceledAt" DATETIME,
    "cancelReason" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "Order_tableId_fkey" FOREIGN KEY ("tableId") REFERENCES "Table" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "Order_waiterId_fkey" FOREIGN KEY ("waiterId") REFERENCES "User" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "Order_approvedById_fkey" FOREIGN KEY ("approvedById") REFERENCES "User" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);
INSERT INTO "new_Order" ("approvedAt", "approvedById", "cancelReason", "canceledAt", "closedAt", "createdAt", "discountAmountSnapshot", "discountReason", "id", "orderType", "sentAt", "serviceChargeSnapshot", "serviceChargeWaived", "status", "subtotalSnapshot", "tableId", "totalSnapshot", "updatedAt", "waiterId")
SELECT "approvedAt", "approvedById", "cancelReason", "canceledAt", "closedAt", "createdAt", "discountAmountSnapshot", "discountReason", "id", "orderType", "sentAt", "serviceChargeSnapshot", "serviceChargeWaived", "status", "subtotalSnapshot", "tableId", "totalSnapshot", "updatedAt", "waiterId" FROM "Order";
DROP TABLE "Order";
ALTER TABLE "new_Order" RENAME TO "Order";
CREATE INDEX "Order_status_idx" ON "Order"("status");
CREATE INDEX "Order_waiterId_idx" ON "Order"("waiterId");
CREATE INDEX "Order_tableId_idx" ON "Order"("tableId");
CREATE INDEX "Order_createdAt_idx" ON "Order"("createdAt");
CREATE INDEX "Order_closedAt_idx" ON "Order"("closedAt");
CREATE INDEX "Order_sentAt_idx" ON "Order"("sentAt");
DROP TABLE "Discount";
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;
