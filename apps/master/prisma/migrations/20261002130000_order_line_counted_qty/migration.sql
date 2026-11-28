-- D26: how many portions of a line the item's latest Sanoq already counted.
-- ADD COLUMN with a constant default: SQLite does not rewrite the table.
ALTER TABLE "OrderLine" ADD COLUMN "countedQty" INTEGER NOT NULL DEFAULT 0;

-- D26 for lines already open when this build is installed: a live line on a
-- DRAFT or SENT order, added before its item's latest Sanoq, was counted by it.
-- Lines on closed or cancelled orders keep 0 (a closed line is never restored).
UPDATE "OrderLine" SET "countedQty" = "quantity"
WHERE "isCanceled" = 0
  AND "orderId" IN (SELECT "id" FROM "Order" WHERE "status" IN ('DRAFT', 'SENT'))
  AND "createdAt" < (
    SELECT MAX(s."createdAt") FROM "StockEntry" s
    WHERE s."menuItemId" = "OrderLine"."menuItemId" AND s."kind" = 'COUNT'
  );
