-- AlterEnum: add REJECTED to ReviewStatus safely in one transaction
CREATE TYPE "ReviewStatus_new" AS ENUM (
  'NEW',
  'AI_PROCESSING',
  'PENDING_APPROVAL',
  'APPROVED',
  'REJECTED',
  'PUBLISH_QUEUED',
  'PUBLISHED',
  'FAILED',
  'ESCALATED',
  'IGNORED'
);

ALTER TABLE "Review" ALTER COLUMN "status" DROP DEFAULT;
ALTER TABLE "Review"
  ALTER COLUMN "status" TYPE "ReviewStatus_new"
  USING ("status"::text::"ReviewStatus_new");
ALTER TABLE "ReviewReply" ALTER COLUMN "status" DROP DEFAULT;
ALTER TABLE "ReviewReply"
  ALTER COLUMN "status" TYPE "ReviewStatus_new"
  USING ("status"::text::"ReviewStatus_new");
ALTER TABLE "ReviewAudit"
  ALTER COLUMN "fromStatus" TYPE "ReviewStatus_new"
  USING ("fromStatus"::text::"ReviewStatus_new");
ALTER TABLE "ReviewAudit"
  ALTER COLUMN "toStatus" TYPE "ReviewStatus_new"
  USING ("toStatus"::text::"ReviewStatus_new");

ALTER TYPE "ReviewStatus" RENAME TO "ReviewStatus_old";
ALTER TYPE "ReviewStatus_new" RENAME TO "ReviewStatus";
DROP TYPE "ReviewStatus_old";

ALTER TABLE "Review" ALTER COLUMN "status" SET DEFAULT 'NEW';
ALTER TABLE "ReviewReply" ALTER COLUMN "status" SET DEFAULT 'APPROVED';

-- CreateEnum
CREATE TYPE "ApprovalSource" AS ENUM ('HUMAN', 'AUTOMATION');

-- AlterTable: Review approval queue fields
ALTER TABLE "Review"
  ADD COLUMN "draftVersion" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "latestRiskLevel" TEXT,
  ADD COLUMN "assignedReviewerUserId" UUID,
  ADD COLUMN "assignedReviewerAdminId" UUID,
  ADD COLUMN "approvalNotes" TEXT,
  ADD COLUMN "approvedByUserId" UUID,
  ADD COLUMN "approvedByAdminId" UUID,
  ADD COLUMN "approvedAt" TIMESTAMP(3),
  ADD COLUMN "approvedReviewRevision" INTEGER,
  ADD COLUMN "approvedDraftVersion" INTEGER,
  ADD COLUMN "approvalSource" "ApprovalSource",
  ADD COLUMN "rejectedByUserId" UUID,
  ADD COLUMN "rejectedByAdminId" UUID,
  ADD COLUMN "rejectedAt" TIMESTAMP(3),
  ADD COLUMN "rejectionReason" TEXT;

-- AlterTable: ReviewAudit platform admin actor
ALTER TABLE "ReviewAudit"
  ADD COLUMN "actorPlatformAdminId" UUID;

-- CreateIndex
CREATE INDEX "Review_organizationId_assignedReviewerUserId_status_idx"
  ON "Review"("organizationId", "assignedReviewerUserId", "status");
CREATE INDEX "Review_organizationId_assignedReviewerAdminId_status_idx"
  ON "Review"("organizationId", "assignedReviewerAdminId", "status");
CREATE INDEX "Review_organizationId_latestRiskLevel_status_idx"
  ON "Review"("organizationId", "latestRiskLevel", "status");

-- AddForeignKey
ALTER TABLE "Review"
  ADD CONSTRAINT "Review_assignedReviewerUserId_fkey"
  FOREIGN KEY ("assignedReviewerUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "Review"
  ADD CONSTRAINT "Review_assignedReviewerAdminId_fkey"
  FOREIGN KEY ("assignedReviewerAdminId") REFERENCES "PlatformAdmin"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "Review"
  ADD CONSTRAINT "Review_approvedByUserId_fkey"
  FOREIGN KEY ("approvedByUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "Review"
  ADD CONSTRAINT "Review_approvedByAdminId_fkey"
  FOREIGN KEY ("approvedByAdminId") REFERENCES "PlatformAdmin"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "Review"
  ADD CONSTRAINT "Review_rejectedByUserId_fkey"
  FOREIGN KEY ("rejectedByUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "Review"
  ADD CONSTRAINT "Review_rejectedByAdminId_fkey"
  FOREIGN KEY ("rejectedByAdminId") REFERENCES "PlatformAdmin"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "ReviewAudit"
  ADD CONSTRAINT "ReviewAudit_actorPlatformAdminId_fkey"
  FOREIGN KEY ("actorPlatformAdminId") REFERENCES "PlatformAdmin"("id") ON DELETE SET NULL ON UPDATE CASCADE;
