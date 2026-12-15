ALTER TABLE "Review"
ADD COLUMN "remoteDeletedAt" TIMESTAMP(3),
ADD COLUMN "remoteReplyRemovedAt" TIMESTAMP(3),
ADD COLUMN "autoRepublishBlocked" BOOLEAN NOT NULL DEFAULT false;
