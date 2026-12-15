-- CreateTable
CREATE TABLE "PayoutLine" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "ownerId" TEXT NOT NULL,
    "wallet" TEXT NOT NULL,
    "stroops" TEXT NOT NULL,
    "createdAt" TEXT NOT NULL
);

-- CreateIndex
CREATE UNIQUE INDEX "PayoutLine_ownerId_wallet_key" ON "PayoutLine"("ownerId", "wallet");
