ALTER TABLE "Notification" ALTER COLUMN "userId" DROP NOT NULL;
ALTER TABLE "Notification" ADD COLUMN "platformAdminId" UUID REFERENCES "PlatformAdmin"("id") ON DELETE CASCADE;
ALTER TABLE "Notification" ADD CONSTRAINT "Notification_one_recipient" CHECK (("userId" IS NULL) <> ("platformAdminId" IS NULL));
CREATE INDEX "Notification_platformAdminId_createdAt_idx" ON "Notification"("platformAdminId", "createdAt");
CREATE TABLE "NotificationPreference" ("id" UUID PRIMARY KEY, "ownerKey" TEXT NOT NULL UNIQUE, "settings" JSONB NOT NULL, "updatedAt" TIMESTAMP(3) NOT NULL);
CREATE TABLE "NotificationProjectionCursor" ("source" TEXT PRIMARY KEY, "since" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "lastId" TEXT NOT NULL DEFAULT '');
