-- AlterTable
ALTER TABLE "StockEntry" ADD COLUMN "costPriceBefore" DECIMAL;

-- AlterTable
ALTER TABLE "StockEntry" ADD COLUMN "costPriceSet" BOOLEAN NOT NULL DEFAULT false;
