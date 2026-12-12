ALTER TABLE "Notification"
ADD COLUMN "category" TEXT NOT NULL DEFAULT 'SYSTEM',
ADD COLUMN "severity" TEXT NOT NULL DEFAULT 'INFO',
ADD COLUMN "locationId" UUID,
ADD COLUMN "entityType" TEXT,
ADD COLUMN "entityId" TEXT,
ADD COLUMN "actionUrl" TEXT,
ADD COLUMN "deduplicationKey" TEXT,
ADD COLUMN "archivedAt" TIMESTAMP(3);
CREATE UNIQUE INDEX "Notification_deduplicationKey_key" ON "Notification"("deduplicationKey");
