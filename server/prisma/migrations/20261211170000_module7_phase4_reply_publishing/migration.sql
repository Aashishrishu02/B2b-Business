-- CreateEnum
CREATE TYPE "PublishAttemptStatus" AS ENUM (
  'QUEUED',
  'PUBLISHING',
  'RETRYING',
  'PUBLISHED',
  'BLOCKED',
  'FAILED',
  'RECONCILIATION_REQUIRED',
  'CANCELLED'
);

-- AlterTable: ReviewReply platform admin author
ALTER TABLE "ReviewReply"
  ADD COLUMN "authorPlatformAdminId" UUID;

-- CreateTable: ReplyPublishAttempt
CREATE TABLE "ReplyPublishAttempt" (
  "id" UUID NOT NULL,
  "organizationId" UUID NOT NULL,
  "locationId" UUID NOT NULL,
  "reviewId" UUID NOT NULL,
  "approvalSource" "ApprovalSource" NOT NULL,
  "status" "PublishAttemptStatus" NOT NULL DEFAULT 'QUEUED',
  "idempotencyKey" TEXT NOT NULL,
  "replyTextSnapshot" TEXT NOT NULL,
  "reviewRevision" INTEGER NOT NULL,
  "draftVersion" INTEGER NOT NULL,
  "automationVersion" INTEGER NOT NULL,
  "requestedByUserId" UUID,
  "requestedByAdminId" UUID,
  "attemptCount" INTEGER NOT NULL DEFAULT 0,
  "maxAttempts" INTEGER NOT NULL DEFAULT 5,
  "nextRetryAt" TIMESTAMP(3),
  "lastErrorCode" TEXT,
  "lastErrorCategory" TEXT,
  "lastErrorMessage" TEXT,
  "remoteVerifiedAt" TIMESTAMP(3),
  "publishedAt" TIMESTAMP(3),
  "cancelledAt" TIMESTAMP(3),
  "cancelledByUserId" UUID,
  "cancelledByAdminId" UUID,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,

  CONSTRAINT "ReplyPublishAttempt_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ReplyPublishAttempt_idempotencyKey_key"
  ON "ReplyPublishAttempt"("idempotencyKey");
CREATE INDEX "ReplyPublishAttempt_organizationId_status_createdAt_idx"
  ON "ReplyPublishAttempt"("organizationId", "status", "createdAt");
CREATE INDEX "ReplyPublishAttempt_locationId_status_createdAt_idx"
  ON "ReplyPublishAttempt"("locationId", "status", "createdAt");
CREATE INDEX "ReplyPublishAttempt_reviewId_createdAt_idx"
  ON "ReplyPublishAttempt"("reviewId", "createdAt");

-- AddForeignKey
ALTER TABLE "ReviewReply"
  ADD CONSTRAINT "ReviewReply_authorPlatformAdminId_fkey"
  FOREIGN KEY ("authorPlatformAdminId") REFERENCES "PlatformAdmin"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "ReplyPublishAttempt"
  ADD CONSTRAINT "ReplyPublishAttempt_organizationId_fkey"
  FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ReplyPublishAttempt"
  ADD CONSTRAINT "ReplyPublishAttempt_locationId_fkey"
  FOREIGN KEY ("locationId") REFERENCES "Location"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ReplyPublishAttempt"
  ADD CONSTRAINT "ReplyPublishAttempt_reviewId_fkey"
  FOREIGN KEY ("reviewId") REFERENCES "Review"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ReplyPublishAttempt"
  ADD CONSTRAINT "ReplyPublishAttempt_requestedByUserId_fkey"
  FOREIGN KEY ("requestedByUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "ReplyPublishAttempt"
  ADD CONSTRAINT "ReplyPublishAttempt_requestedByAdminId_fkey"
  FOREIGN KEY ("requestedByAdminId") REFERENCES "PlatformAdmin"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "ReplyPublishAttempt"
  ADD CONSTRAINT "ReplyPublishAttempt_cancelledByUserId_fkey"
  FOREIGN KEY ("cancelledByUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "ReplyPublishAttempt"
  ADD CONSTRAINT "ReplyPublishAttempt_cancelledByAdminId_fkey"
  FOREIGN KEY ("cancelledByAdminId") REFERENCES "PlatformAdmin"("id") ON DELETE SET NULL ON UPDATE CASCADE;
