-- AlterEnum: Add Phase 3 platform and business roles cleanly (preserving all existing enum values)
ALTER TYPE "PlatformRole" ADD VALUE IF NOT EXISTS 'PLATFORM_MANAGER';

ALTER TYPE "OrganizationRole" ADD VALUE IF NOT EXISTS 'BUSINESS_MANAGER';
ALTER TYPE "OrganizationRole" ADD VALUE IF NOT EXISTS 'BUSINESS_STAFF';
ALTER TYPE "OrganizationRole" ADD VALUE IF NOT EXISTS 'BUSINESS_VIEWER';

-- AlterTable: Additive mandatory password-change flags (safe defaults for existing users)
ALTER TABLE "PlatformAdmin"
ADD COLUMN "mustChangePassword" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN "passwordResetAt" TIMESTAMP(3);

ALTER TABLE "User"
ADD COLUMN "mustChangePassword" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN "passwordResetAt" TIMESTAMP(3);

-- CreateTable: UserPermissionGrant
CREATE TABLE "UserPermissionGrant" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "permissionKey" TEXT NOT NULL,
    "granted" BOOLEAN NOT NULL DEFAULT true,
    "updatedByAdminId" UUID,
    "updatedByUserId" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "UserPermissionGrant_pkey" PRIMARY KEY ("id")
);

-- CreateTable: PlatformPermissionGrant
CREATE TABLE "PlatformPermissionGrant" (
    "id" UUID NOT NULL,
    "platformAdminId" UUID NOT NULL,
    "permissionKey" TEXT NOT NULL,
    "granted" BOOLEAN NOT NULL DEFAULT true,
    "updatedByAdminId" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PlatformPermissionGrant_pkey" PRIMARY KEY ("id")
);

-- CreateTable: PlatformManagerBusinessAssignment
CREATE TABLE "PlatformManagerBusinessAssignment" (
    "id" UUID NOT NULL,
    "platformAdminId" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "assignedByAdminId" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PlatformManagerBusinessAssignment_pkey" PRIMARY KEY ("id")
);

-- CreateTable: PermissionChangeLog
CREATE TABLE "PermissionChangeLog" (
    "id" UUID NOT NULL,
    "targetType" TEXT NOT NULL,
    "targetUserId" UUID,
    "targetPlatformAdminId" UUID,
    "organizationId" UUID,
    "actorType" "AuditActorType" NOT NULL,
    "actorPlatformAdminId" UUID,
    "actorUserId" UUID,
    "previousRole" TEXT,
    "newRole" TEXT,
    "addedPermissions" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "removedPermissions" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "summary" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PermissionChangeLog_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "UserPermissionGrant_organizationId_userId_idx" ON "UserPermissionGrant"("organizationId", "userId");
CREATE INDEX "UserPermissionGrant_permissionKey_idx" ON "UserPermissionGrant"("permissionKey");
CREATE UNIQUE INDEX "UserPermissionGrant_userId_organizationId_permissionKey_key" ON "UserPermissionGrant"("userId", "organizationId", "permissionKey");

CREATE INDEX "PlatformPermissionGrant_permissionKey_idx" ON "PlatformPermissionGrant"("permissionKey");
CREATE UNIQUE INDEX "PlatformPermissionGrant_platformAdminId_permissionKey_key" ON "PlatformPermissionGrant"("platformAdminId", "permissionKey");

CREATE INDEX "PlatformManagerBusinessAssignment_organizationId_idx" ON "PlatformManagerBusinessAssignment"("organizationId");
CREATE UNIQUE INDEX "PlatformManagerBusinessAssignment_platformAdminId_organizat_key" ON "PlatformManagerBusinessAssignment"("platformAdminId", "organizationId");

CREATE INDEX "PermissionChangeLog_targetUserId_createdAt_idx" ON "PermissionChangeLog"("targetUserId", "createdAt");
CREATE INDEX "PermissionChangeLog_targetPlatformAdminId_createdAt_idx" ON "PermissionChangeLog"("targetPlatformAdminId", "createdAt");
CREATE INDEX "PermissionChangeLog_organizationId_createdAt_idx" ON "PermissionChangeLog"("organizationId", "createdAt");

-- AddForeignKey
ALTER TABLE "UserPermissionGrant" ADD CONSTRAINT "UserPermissionGrant_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "UserPermissionGrant" ADD CONSTRAINT "UserPermissionGrant_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "PlatformPermissionGrant" ADD CONSTRAINT "PlatformPermissionGrant_platformAdminId_fkey" FOREIGN KEY ("platformAdminId") REFERENCES "PlatformAdmin"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "PlatformManagerBusinessAssignment" ADD CONSTRAINT "PlatformManagerBusinessAssignment_platformAdminId_fkey" FOREIGN KEY ("platformAdminId") REFERENCES "PlatformAdmin"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "PlatformManagerBusinessAssignment" ADD CONSTRAINT "PlatformManagerBusinessAssignment_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "PermissionChangeLog" ADD CONSTRAINT "PermissionChangeLog_targetUserId_fkey" FOREIGN KEY ("targetUserId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "PermissionChangeLog" ADD CONSTRAINT "PermissionChangeLog_targetPlatformAdminId_fkey" FOREIGN KEY ("targetPlatformAdminId") REFERENCES "PlatformAdmin"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "PermissionChangeLog" ADD CONSTRAINT "PermissionChangeLog_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;
