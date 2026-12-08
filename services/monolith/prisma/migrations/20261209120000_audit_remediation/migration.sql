-- AlterTable
ALTER TABLE "Customer" ADD COLUMN "anonymized_at" DATETIME;

-- AlterTable
ALTER TABLE "Payment" ADD COLUMN "change_minor" INTEGER;
ALTER TABLE "Payment" ADD COLUMN "tendered_minor" INTEGER;

-- AlterTable
ALTER TABLE "Staff" ADD COLUMN "pin_lookup" TEXT;

-- AlterTable
ALTER TABLE "Terminal" ADD COLUMN "device_key_lookup" TEXT;

-- CreateTable
CREATE TABLE "OrderItemStockDeduction" (
    "order_item_id" TEXT NOT NULL PRIMARY KEY,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- RedefineTables
PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;
CREATE TABLE "new_Ingredient" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "branch_id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "unit" TEXT NOT NULL,
    "reorder_point" REAL NOT NULL,
    "reorder_qty" REAL NOT NULL,
    "unit_cost_minor" REAL NOT NULL DEFAULT 0,
    CONSTRAINT "Ingredient_branch_id_fkey" FOREIGN KEY ("branch_id") REFERENCES "Branch" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
INSERT INTO "new_Ingredient" ("branch_id", "id", "name", "reorder_point", "reorder_qty", "unit") SELECT "branch_id", "id", "name", "reorder_point", "reorder_qty", "unit" FROM "Ingredient";
DROP TABLE "Ingredient";
ALTER TABLE "new_Ingredient" RENAME TO "Ingredient";
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;

-- CreateIndex
CREATE INDEX "Order_branch_id_created_at_idx" ON "Order"("branch_id", "created_at");

-- CreateIndex
CREATE INDEX "Order_terminal_id_created_at_idx" ON "Order"("terminal_id", "created_at");

-- CreateIndex
CREATE INDEX "OrderItem_order_id_idx" ON "OrderItem"("order_id");

-- CreateIndex
CREATE INDEX "Payment_order_id_idx" ON "Payment"("order_id");

-- CreateIndex
CREATE UNIQUE INDEX "Staff_pin_lookup_key" ON "Staff"("pin_lookup");

-- CreateIndex
CREATE INDEX "StockMovement_ingredient_id_idx" ON "StockMovement"("ingredient_id");

-- CreateIndex
CREATE INDEX "StockMovement_branch_id_created_at_idx" ON "StockMovement"("branch_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "Terminal_device_key_lookup_key" ON "Terminal"("device_key_lookup");


-- Data: move the standard ingredient costs that used to be hard-coded in the reporting code into the data.
UPDATE "Ingredient" SET "unit_cost_minor" = 2 WHERE "name" IN ('Espresso Roast Beans', 'Drip Coffee Beans') AND "unit_cost_minor" = 0;
UPDATE "Ingredient" SET "unit_cost_minor" = 0.2 WHERE "name" IN ('Whole Milk', 'Oat Milk') AND "unit_cost_minor" = 0;
UPDATE "Ingredient" SET "unit_cost_minor" = 10 WHERE "name" = 'Uji Matcha Powder' AND "unit_cost_minor" = 0;
UPDATE "Ingredient" SET "unit_cost_minor" = 100 WHERE "name" = 'Frozen Chocolate Croissants' AND "unit_cost_minor" = 0;
UPDATE "Ingredient" SET "unit_cost_minor" = 80 WHERE "name" = 'Frozen Blueberry Muffins' AND "unit_cost_minor" = 0;
UPDATE "Ingredient" SET "unit_cost_minor" = 50 WHERE "name" = 'Turkey Breast Slices' AND "unit_cost_minor" = 0;
UPDATE "Ingredient" SET "unit_cost_minor" = 60 WHERE "name" = 'Panini Bread Loaves' AND "unit_cost_minor" = 0;
