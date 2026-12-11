-- AlterTable: additive Phase 2 review processing & revision tracking fields
ALTER TABLE "Review"
  ADD COLUMN "reviewRevision" INTEGER NOT NULL DEFAULT 1,
  ADD COLUMN "lastProcessedRevision" INTEGER,
  ADD COLUMN "autoPublishEligible" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "autoProcessedAt" TIMESTAMP(3),
  ADD COLUMN "automationPolicyVersion" INTEGER,
  ADD COLUMN "processingReason" TEXT,
  ADD COLUMN "automationVersion" INTEGER NOT NULL DEFAULT 0;

-- Index for Phase 2/3 status & eligibility queries
CREATE INDEX "Review_organizationId_autoPublishEligible_status_idx"
  ON "Review"("organizationId", "autoPublishEligible", "status");
