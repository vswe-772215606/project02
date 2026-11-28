-- CreateTable
CREATE TABLE "DayClose" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "day" TEXT NOT NULL,
    "windowStart" DATETIME NOT NULL,
    "closedAt" DATETIME NOT NULL,
    "previousCloseId" TEXT,
    "opening" DECIMAL NOT NULL,
    "cashInAtClose" DECIMAL NOT NULL,
    "cashOutAtClose" DECIMAL NOT NULL,
    "expectedAtClose" DECIMAL NOT NULL,
    "counted" DECIMAL NOT NULL,
    "carryOver" DECIMAL NOT NULL,
    "unpaidServiceAtClose" DECIMAL NOT NULL,
    "closedById" TEXT NOT NULL,
    "reportSentAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "DayClose_closedById_fkey" FOREIGN KEY ("closedById") REFERENCES "User" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "DayClose_previousCloseId_fkey" FOREIGN KEY ("previousCloseId") REFERENCES "DayClose" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateIndex
CREATE UNIQUE INDEX "DayClose_day_key" ON "DayClose"("day");

-- CreateIndex
CREATE UNIQUE INDEX "DayClose_previousCloseId_key" ON "DayClose"("previousCloseId");

-- CreateIndex
CREATE INDEX "DayClose_closedAt_idx" ON "DayClose"("closedAt");

-- CreateIndex
CREATE INDEX "DayClose_windowStart_idx" ON "DayClose"("windowStart");
