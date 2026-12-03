-- Data only, no DDL. v0.1.x stored a 0 so'm nasiya row when the pay screen sent
-- an empty debt line beside a cash or card payment, and such a debt stays OPEN
-- for ever: nothing is owed, so nothing can be repaid to close it. Close every
-- debt that was opened for nothing and has nothing left, on the day it was
-- opened. No amount changes, and a debt that ever held money is not touched.
UPDATE "Debt"
SET "status" = 'PAID',
    "closedAt" = COALESCE("closedAt", "openedAt")
WHERE "status" = 'OPEN'
  AND CAST("originalAmount" AS REAL) = 0
  AND CAST("remainingAmount" AS REAL) = 0;
