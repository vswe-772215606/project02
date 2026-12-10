-- A payout can name the days it pays for: an inclusive pair of trading-day keys
-- ("YYYY-MM-DD"). Both are set or both are NULL. A payout without them (an older
-- row, or one entered at the day's close) belongs to the day it was paid.
-- AlterTable
ALTER TABLE "WaiterPayout" ADD COLUMN "periodFrom" TEXT;
ALTER TABLE "WaiterPayout" ADD COLUMN "periodTo" TEXT;

-- CreateIndex
CREATE INDEX "WaiterPayout_periodTo_idx" ON "WaiterPayout"("periodTo");
