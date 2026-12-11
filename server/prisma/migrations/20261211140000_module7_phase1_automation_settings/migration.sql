-- AlterEnum: extend ReplyMode safely in a single transaction
CREATE TYPE "ReplyMode_new" AS ENUM ('DISABLED', 'MANUAL', 'APPROVAL_QUEUE', 'AUTO_PILOT');
ALTER TABLE "Location" ALTER COLUMN "replyMode" DROP DEFAULT;
ALTER TABLE "Location"
  ALTER COLUMN "replyMode" TYPE "ReplyMode_new"
  USING ("replyMode"::text::"ReplyMode_new");
ALTER TYPE "ReplyMode" RENAME TO "ReplyMode_old";
ALTER TYPE "ReplyMode_new" RENAME TO "ReplyMode";
DROP TYPE "ReplyMode_old";

-- AlterTable: Organization automation defaults (disabled by default)
ALTER TABLE "Organization"
  ADD COLUMN "automationReplyMode" "ReplyMode" NOT NULL DEFAULT 'DISABLED',
  ADD COLUMN "automationAutoPilotEnabled" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "automationMinRating" INTEGER NOT NULL DEFAULT 4,
  ADD COLUMN "automationMaxRating" INTEGER NOT NULL DEFAULT 5,
  ADD COLUMN "automationDefaultTone" TEXT NOT NULL DEFAULT 'PROFESSIONAL',
  ADD COLUMN "automationMatchLanguage" BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN "automationInstructions" TEXT,
  ADD COLUMN "automationAutoPublishConsent" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "automationConsentGrantedAt" TIMESTAMP(3),
  ADD COLUMN "automationConsentByUserId" UUID,
  ADD COLUMN "automationConsentByAdminId" UUID,
  ADD COLUMN "automationPolicyVersion" INTEGER NOT NULL DEFAULT 1,
  ADD COLUMN "automationPolicyUpdatedAt" TIMESTAMP(3);

-- AlterTable: Location automation overrides & explicit consent (default DISABLED, consent=false)
ALTER TABLE "Location"
  ALTER COLUMN "replyMode" SET DEFAULT 'DISABLED',
  ADD COLUMN "useOrganizationDefaults" BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN "defaultTone" TEXT NOT NULL DEFAULT 'PROFESSIONAL',
  ADD COLUMN "matchReviewerLanguage" BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN "customInstructions" TEXT,
  ADD COLUMN "autoPublishConsent" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "autoPublishConsentAt" TIMESTAMP(3),
  ADD COLUMN "autoPublishConsentByUserId" UUID,
  ADD COLUMN "autoPublishConsentByAdminId" UUID,
  ADD COLUMN "automationPolicyVersion" INTEGER NOT NULL DEFAULT 1,
  ADD COLUMN "automationPolicyUpdatedAt" TIMESTAMP(3);

-- CreateTable: AutomationPolicyHistory
CREATE TABLE "AutomationPolicyHistory" (
  "id" UUID NOT NULL,
  "organizationId" UUID NOT NULL,
  "locationId" UUID,
  "scopeType" TEXT NOT NULL,
  "action" TEXT NOT NULL,
  "actorType" "AuditActorType" NOT NULL,
  "actorUserId" UUID,
  "actorAdminId" UUID,
  "policyVersion" INTEGER NOT NULL,
  "previousState" JSONB,
  "nextState" JSONB NOT NULL,
  "reason" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "AutomationPolicyHistory_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "AutomationPolicyHistory_organizationId_createdAt_idx" ON "AutomationPolicyHistory"("organizationId", "createdAt");
CREATE INDEX "AutomationPolicyHistory_locationId_createdAt_idx" ON "AutomationPolicyHistory"("locationId", "createdAt");

-- AddForeignKey
ALTER TABLE "Organization"
  ADD CONSTRAINT "Organization_automationConsentByUserId_fkey"
  FOREIGN KEY ("automationConsentByUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "Organization"
  ADD CONSTRAINT "Organization_automationConsentByAdminId_fkey"
  FOREIGN KEY ("automationConsentByAdminId") REFERENCES "PlatformAdmin"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "Location"
  ADD CONSTRAINT "Location_autoPublishConsentByUserId_fkey"
  FOREIGN KEY ("autoPublishConsentByUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "Location"
  ADD CONSTRAINT "Location_autoPublishConsentByAdminId_fkey"
  FOREIGN KEY ("autoPublishConsentByAdminId") REFERENCES "PlatformAdmin"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "AutomationPolicyHistory"
  ADD CONSTRAINT "AutomationPolicyHistory_organizationId_fkey"
  FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "AutomationPolicyHistory"
  ADD CONSTRAINT "AutomationPolicyHistory_locationId_fkey"
  FOREIGN KEY ("locationId") REFERENCES "Location"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "AutomationPolicyHistory"
  ADD CONSTRAINT "AutomationPolicyHistory_actorUserId_fkey"
  FOREIGN KEY ("actorUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "AutomationPolicyHistory"
  ADD CONSTRAINT "AutomationPolicyHistory_actorAdminId_fkey"
  FOREIGN KEY ("actorAdminId") REFERENCES "PlatformAdmin"("id") ON DELETE SET NULL ON UPDATE CASCADE;
