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

-- Qoldiq counts from the first day of the month this build first runs in;
-- months before it are taken as paid (open question 1). A trading day ends at
-- 05:00 Tashkent (UTC+5), so the trading date is the UTC date. updatedAt is
-- written as epoch milliseconds, the way Prisma stores DateTime on SQLite.
INSERT OR IGNORE INTO "Setting" ("key", "value", "updatedAt")
VALUES ('waiter_pay_since', strftime('%Y-%m-01', 'now'), CAST(strftime('%s', 'now') AS INTEGER) * 1000);
