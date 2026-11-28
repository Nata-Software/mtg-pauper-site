-- CreateTable
CREATE TABLE "MplAccountAlias" (
    "alias" TEXT NOT NULL,
    "canonical" TEXT NOT NULL,
    "note" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MplAccountAlias_pkey" PRIMARY KEY ("alias")
);

-- CreateIndex
CREATE INDEX "MplAccountAlias_canonical_idx" ON "MplAccountAlias"("canonical");
