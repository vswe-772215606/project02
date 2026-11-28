-- v0.1.x set a written-off debt that was later partly repaid back to PARTIAL. The
-- current rule (lib/debt-ledger-row.ts debtStatusAfterRepayment) keeps such a
-- debt WRITTEN_OFF while money is still owed, and PAID once nothing is. Relabel
-- the old rows so the stored status matches what every screen shows and the
-- written-off filter finds them. Only the status label changes: no amount, no
-- date. A row with nothing left owed is not touched (the code shows it PAID).
UPDATE "Debt"
SET "status" = 'WRITTEN_OFF'
WHERE "writtenOffAt" IS NOT NULL
  AND "status" = 'PARTIAL'
  AND CAST("remainingAmount" AS REAL) > 0;
