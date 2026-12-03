-- "Egasi oldi": cash the owner takes out of the drawer. It is Chiqim (the drawer is
-- lighter) and never Xarajat (it is the owner's money, not a cost), so it must be its
-- own category: filed as Operatsion it was subtracted from profit.
-- Data only. Prisma reads the text timestamps SQLite writes here.
INSERT OR IGNORE INTO "ExpenseCategory" ("id", "name", "displayOrder", "isActive", "createdAt", "updatedAt")
VALUES ('seed-cat-owner-draw', 'Egasi oldi', 3, 1, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP);
