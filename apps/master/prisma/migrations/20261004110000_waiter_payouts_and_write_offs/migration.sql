-- CreateTable
CREATE TABLE "WaiterPayout" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "waiterId" TEXT NOT NULL,
    "amount" DECIMAL NOT NULL,
    "note" TEXT,
    "paidAt" DATETIME NOT NULL,
    "createdById" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "WaiterPayout_waiterId_fkey" FOREIGN KEY ("waiterId") REFERENCES "User" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "WaiterPayout_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateIndex
CREATE INDEX "WaiterPayout_waiterId_paidAt_idx" ON "WaiterPayout"("waiterId", "paidAt");

-- CreateIndex
CREATE INDEX "WaiterPayout_paidAt_idx" ON "WaiterPayout"("paidAt");

-- Qoldiq counts from the trading day this build is first installed on: Xizmat
-- haqi earned before it was paid out under the old version and is taken as
-- paid. The owner can move the day in Sozlamalar. date('now') is the UTC date;
-- a trading day starts at 05:00 Tashkent (UTC+5) = 00:00 UTC, so the UTC date
-- is exactly the Tashkent trading date. OR IGNORE: a value already stored is
-- never overwritten. updatedAt is written as epoch milliseconds, the way Prisma
-- stores DateTime on SQLite.
INSERT OR IGNORE INTO "Setting" ("key", "value", "updatedAt")
VALUES ('waiter_pay_since', date('now'), CAST(strftime('%s', 'now') AS INTEGER) * 1000);
