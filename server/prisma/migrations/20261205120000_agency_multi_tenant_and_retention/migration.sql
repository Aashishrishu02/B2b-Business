-- CreateEnum
CREATE TYPE "OrganizationType" AS ENUM ('BUSINESS', 'AGENCY');

-- CreateEnum
CREATE TYPE "AgencyClientStatus" AS ENUM ('ACTIVE', 'INVITED', 'OFFBOARDING', 'DISCONNECTED');

-- CreateEnum
CREATE TYPE "ClientInvitationStatus" AS ENUM ('PENDING', 'ACCEPTED', 'REVOKED', 'EXPIRED');

-- CreateEnum
CREATE TYPE "ClientAccessRole" AS ENUM ('CLIENT_OWNER', 'CLIENT_MANAGER', 'CLIENT_VIEWER');

-- CreateEnum
CREATE TYPE "GoogleAuthModel" AS ENUM ('OWNER_OAUTH', 'AGENCY_MANAGER');

-- CreateEnum
CREATE TYPE "OffboardingStatus" AS ENUM ('NONE', 'REQUESTED', 'IN_PROGRESS', 'COMPLETED');

-- DropIndex
DROP INDEX "Location_googleResourceName_key";

-- AlterTable
ALTER TABLE "BusinessMedia" ADD COLUMN     "contentCachedAt" TIMESTAMP(3),
ADD COLUMN     "retentionExpiresAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "BusinessPost" ADD COLUMN     "contentCachedAt" TIMESTAMP(3),
ADD COLUMN     "retentionExpiresAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "GoogleAccount" ADD COLUMN     "agencyClientId" UUID;

-- AlterTable
ALTER TABLE "GoogleConnection" ADD COLUMN     "agencyClientId" UUID,
ADD COLUMN     "authModel" "GoogleAuthModel" NOT NULL DEFAULT 'OWNER_OAUTH',
ADD COLUMN     "consentConfirmedByUserId" UUID,
ADD COLUMN     "offboardingDueAt" TIMESTAMP(3),
ADD COLUMN     "offboardingRequestedAt" TIMESTAMP(3),
ADD COLUMN     "offboardingStatus" "OffboardingStatus" NOT NULL DEFAULT 'NONE',
ADD COLUMN     "projectOwnershipNote" TEXT,
ADD COLUMN     "userConsentAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "Location" ADD COLUMN     "agencyClientId" UUID,
ADD COLUMN     "contentCachedAt" TIMESTAMP(3),
ADD COLUMN     "retentionExpiresAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "LocationPerformance" ADD COLUMN     "contentCachedAt" TIMESTAMP(3),
ADD COLUMN     "retentionExpiresAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "Organization" ADD COLUMN     "type" "OrganizationType" NOT NULL DEFAULT 'BUSINESS';

-- AlterTable
ALTER TABLE "Review" ADD COLUMN     "consentConfirmedAt" TIMESTAMP(3),
ADD COLUMN     "consentConfirmedByUserId" UUID,
ADD COLUMN     "contentCachedAt" TIMESTAMP(3),
ADD COLUMN     "retentionExpiresAt" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "AgencyClient" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "contactName" TEXT,
    "contactEmail" TEXT,
    "externalRef" TEXT,
    "status" "AgencyClientStatus" NOT NULL DEFAULT 'ACTIVE',
    "notes" TEXT,
    "offboardingStatus" "OffboardingStatus" NOT NULL DEFAULT 'NONE',
    "offboardingRequestedAt" TIMESTAMP(3),
    "offboardingDueAt" TIMESTAMP(3),
    "offboardingCompletedAt" TIMESTAMP(3),
    "disconnectedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AgencyClient_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AgencyClientInvitation" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "agencyClientId" UUID NOT NULL,
    "email" TEXT NOT NULL,
    "clientRole" "ClientAccessRole" NOT NULL DEFAULT 'CLIENT_MANAGER',
    "tokenHash" TEXT NOT NULL,
    "status" "ClientInvitationStatus" NOT NULL DEFAULT 'PENDING',
    "invitedByUserId" UUID,
    "acceptedByUserId" UUID,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "acceptedAt" TIMESTAMP(3),
    "revokedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AgencyClientInvitation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ClientMembership" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "agencyClientId" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "clientRole" "ClientAccessRole" NOT NULL DEFAULT 'CLIENT_VIEWER',
    "status" "MembershipStatus" NOT NULL DEFAULT 'ACTIVE',
    "canViewAnalytics" BOOLEAN NOT NULL DEFAULT true,
    "canViewReviews" BOOLEAN NOT NULL DEFAULT true,
    "canDraftReplies" BOOLEAN NOT NULL DEFAULT false,
    "canPublishReplies" BOOLEAN NOT NULL DEFAULT false,
    "canManageConnections" BOOLEAN NOT NULL DEFAULT false,
    "canTriggerSync" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ClientMembership_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LocationAssignment" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "locationId" UUID NOT NULL,
    "membershipId" UUID,
    "agencyClientId" UUID,
    "assignedByUserId" UUID,
    "canView" BOOLEAN NOT NULL DEFAULT true,
    "canSync" BOOLEAN NOT NULL DEFAULT false,
    "canDraftReply" BOOLEAN NOT NULL DEFAULT false,
    "canPublishReply" BOOLEAN NOT NULL DEFAULT false,
    "canManageSettings" BOOLEAN NOT NULL DEFAULT false,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "LocationAssignment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "GoogleRetentionAudit" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "triggeredByUserId" UUID,
    "actionType" TEXT NOT NULL,
    "expiredReviewsPurged" INTEGER NOT NULL DEFAULT 0,
    "expiredMediaPurged" INTEGER NOT NULL DEFAULT 0,
    "expiredPostsPurged" INTEGER NOT NULL DEFAULT 0,
    "expiredMetricsPurged" INTEGER NOT NULL DEFAULT 0,
    "locationsScrubbed" INTEGER NOT NULL DEFAULT 0,
    "notes" TEXT,
    "executedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "GoogleRetentionAudit_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "AgencyClient_organizationId_status_idx" ON "AgencyClient"("organizationId", "status");

-- CreateIndex
CREATE INDEX "AgencyClient_organizationId_offboardingStatus_idx" ON "AgencyClient"("organizationId", "offboardingStatus");

-- CreateIndex
CREATE UNIQUE INDEX "AgencyClient_organizationId_slug_key" ON "AgencyClient"("organizationId", "slug");

-- CreateIndex
CREATE UNIQUE INDEX "AgencyClientInvitation_tokenHash_key" ON "AgencyClientInvitation"("tokenHash");

-- CreateIndex
CREATE INDEX "AgencyClientInvitation_organizationId_agencyClientId_status_idx" ON "AgencyClientInvitation"("organizationId", "agencyClientId", "status");

-- CreateIndex
CREATE INDEX "AgencyClientInvitation_email_status_idx" ON "AgencyClientInvitation"("email", "status");

-- CreateIndex
CREATE INDEX "AgencyClientInvitation_expiresAt_idx" ON "AgencyClientInvitation"("expiresAt");

-- CreateIndex
CREATE INDEX "ClientMembership_organizationId_userId_status_idx" ON "ClientMembership"("organizationId", "userId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "ClientMembership_agencyClientId_userId_key" ON "ClientMembership"("agencyClientId", "userId");

-- CreateIndex
CREATE INDEX "LocationAssignment_organizationId_isActive_idx" ON "LocationAssignment"("organizationId", "isActive");

-- CreateIndex
CREATE INDEX "LocationAssignment_membershipId_isActive_idx" ON "LocationAssignment"("membershipId", "isActive");

-- CreateIndex
CREATE INDEX "LocationAssignment_agencyClientId_isActive_idx" ON "LocationAssignment"("agencyClientId", "isActive");

-- CreateIndex
CREATE UNIQUE INDEX "LocationAssignment_locationId_membershipId_key" ON "LocationAssignment"("locationId", "membershipId");

-- CreateIndex
CREATE UNIQUE INDEX "LocationAssignment_locationId_agencyClientId_key" ON "LocationAssignment"("locationId", "agencyClientId");

-- CreateIndex
CREATE INDEX "GoogleRetentionAudit_organizationId_executedAt_idx" ON "GoogleRetentionAudit"("organizationId", "executedAt");

-- CreateIndex
CREATE INDEX "BusinessMedia_retentionExpiresAt_idx" ON "BusinessMedia"("retentionExpiresAt");

-- CreateIndex
CREATE INDEX "BusinessPost_retentionExpiresAt_idx" ON "BusinessPost"("retentionExpiresAt");

-- CreateIndex
CREATE INDEX "GoogleAccount_organizationId_agencyClientId_idx" ON "GoogleAccount"("organizationId", "agencyClientId");

-- CreateIndex
CREATE INDEX "GoogleConnection_organizationId_agencyClientId_idx" ON "GoogleConnection"("organizationId", "agencyClientId");

-- CreateIndex
CREATE INDEX "Location_organizationId_agencyClientId_idx" ON "Location"("organizationId", "agencyClientId");

-- CreateIndex
CREATE INDEX "Location_retentionExpiresAt_idx" ON "Location"("retentionExpiresAt");

-- CreateIndex
CREATE UNIQUE INDEX "Location_organizationId_googleResourceName_key" ON "Location"("organizationId", "googleResourceName");

-- CreateIndex
CREATE INDEX "LocationPerformance_retentionExpiresAt_idx" ON "LocationPerformance"("retentionExpiresAt");

-- CreateIndex
CREATE INDEX "Organization_type_status_idx" ON "Organization"("type", "status");

-- CreateIndex
CREATE INDEX "Review_retentionExpiresAt_idx" ON "Review"("retentionExpiresAt");

-- AddForeignKey
ALTER TABLE "GoogleConnection" ADD CONSTRAINT "GoogleConnection_consentConfirmedByUserId_fkey" FOREIGN KEY ("consentConfirmedByUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GoogleConnection" ADD CONSTRAINT "GoogleConnection_agencyClientId_fkey" FOREIGN KEY ("agencyClientId") REFERENCES "AgencyClient"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GoogleAccount" ADD CONSTRAINT "GoogleAccount_agencyClientId_fkey" FOREIGN KEY ("agencyClientId") REFERENCES "AgencyClient"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Location" ADD CONSTRAINT "Location_agencyClientId_fkey" FOREIGN KEY ("agencyClientId") REFERENCES "AgencyClient"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AgencyClient" ADD CONSTRAINT "AgencyClient_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AgencyClientInvitation" ADD CONSTRAINT "AgencyClientInvitation_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AgencyClientInvitation" ADD CONSTRAINT "AgencyClientInvitation_agencyClientId_fkey" FOREIGN KEY ("agencyClientId") REFERENCES "AgencyClient"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AgencyClientInvitation" ADD CONSTRAINT "AgencyClientInvitation_invitedByUserId_fkey" FOREIGN KEY ("invitedByUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AgencyClientInvitation" ADD CONSTRAINT "AgencyClientInvitation_acceptedByUserId_fkey" FOREIGN KEY ("acceptedByUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ClientMembership" ADD CONSTRAINT "ClientMembership_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ClientMembership" ADD CONSTRAINT "ClientMembership_agencyClientId_fkey" FOREIGN KEY ("agencyClientId") REFERENCES "AgencyClient"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ClientMembership" ADD CONSTRAINT "ClientMembership_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LocationAssignment" ADD CONSTRAINT "LocationAssignment_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LocationAssignment" ADD CONSTRAINT "LocationAssignment_locationId_fkey" FOREIGN KEY ("locationId") REFERENCES "Location"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LocationAssignment" ADD CONSTRAINT "LocationAssignment_membershipId_fkey" FOREIGN KEY ("membershipId") REFERENCES "OrganizationMembership"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LocationAssignment" ADD CONSTRAINT "LocationAssignment_agencyClientId_fkey" FOREIGN KEY ("agencyClientId") REFERENCES "AgencyClient"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LocationAssignment" ADD CONSTRAINT "LocationAssignment_assignedByUserId_fkey" FOREIGN KEY ("assignedByUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GoogleRetentionAudit" ADD CONSTRAINT "GoogleRetentionAudit_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GoogleRetentionAudit" ADD CONSTRAINT "GoogleRetentionAudit_triggeredByUserId_fkey" FOREIGN KEY ("triggeredByUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

