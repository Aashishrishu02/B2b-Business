-- CreateTable: InstagramConnection (Phase 3F.3 - Instagram Integration, additive-only)
CREATE TABLE "InstagramConnection" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "metaUserId" TEXT NOT NULL,
    "metaUserName" TEXT,
    "metaUserEmail" TEXT,
    "accessTokenEncrypted" TEXT NOT NULL,
    "tokenExpiresAt" TIMESTAMP(3),
    "grantedScopes" TEXT[],
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "connectedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastRefreshedAt" TIMESTAMP(3),
    "lastSyncedAt" TIMESTAMP(3),
    "lastError" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "InstagramConnection_pkey" PRIMARY KEY ("id")
);

-- CreateTable: InstagramAccount (Phase 3F.3 - Instagram Integration, additive-only)
CREATE TABLE "InstagramAccount" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "locationId" UUID,
    "connectionId" UUID NOT NULL,
    "igUserId" TEXT NOT NULL,
    "facebookPageId" TEXT NOT NULL,
    "facebookPageName" TEXT NOT NULL,
    "pageAccessTokenEncrypted" TEXT,
    "username" TEXT NOT NULL,
    "name" TEXT,
    "accountType" TEXT NOT NULL DEFAULT 'BUSINESS',
    "profilePictureUrl" TEXT,
    "biography" TEXT,
    "website" TEXT,
    "followersCount" INTEGER,
    "followsCount" INTEGER,
    "mediaCount" INTEGER,
    "isDefault" BOOLEAN NOT NULL DEFAULT false,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "lastSyncedAt" TIMESTAMP(3),
    "lastError" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "InstagramAccount_pkey" PRIMARY KEY ("id")
);

-- CreateTable: InstagramInsightSnapshot (Phase 3F.3 - Instagram Integration, additive-only)
CREATE TABLE "InstagramInsightSnapshot" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "instagramAccountId" UUID NOT NULL,
    "metricDate" TEXT NOT NULL,
    "reach" INTEGER,
    "views" INTEGER,
    "accountsEngaged" INTEGER,
    "totalInteractions" INTEGER,
    "followerCountDelta" INTEGER,
    "syncedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "InstagramInsightSnapshot_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "InstagramConnection_organizationId_metaUserId_key" ON "InstagramConnection"("organizationId", "metaUserId");
CREATE INDEX "InstagramConnection_organizationId_status_idx" ON "InstagramConnection"("organizationId", "status");

CREATE UNIQUE INDEX "InstagramAccount_organizationId_igUserId_key" ON "InstagramAccount"("organizationId", "igUserId");
CREATE INDEX "InstagramAccount_organizationId_isActive_idx" ON "InstagramAccount"("organizationId", "isActive");
CREATE INDEX "InstagramAccount_organizationId_locationId_idx" ON "InstagramAccount"("organizationId", "locationId");
CREATE INDEX "InstagramAccount_connectionId_idx" ON "InstagramAccount"("connectionId");

CREATE UNIQUE INDEX "InstagramInsightSnapshot_instagramAccountId_metricDate_key" ON "InstagramInsightSnapshot"("instagramAccountId", "metricDate");
CREATE INDEX "InstagramInsightSnapshot_organizationId_instagramAccountId_metricDate_idx" ON "InstagramInsightSnapshot"("organizationId", "instagramAccountId", "metricDate");

-- AddForeignKey
ALTER TABLE "InstagramConnection" ADD CONSTRAINT "InstagramConnection_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "InstagramAccount" ADD CONSTRAINT "InstagramAccount_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "InstagramAccount" ADD CONSTRAINT "InstagramAccount_locationId_fkey" FOREIGN KEY ("locationId") REFERENCES "Location"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "InstagramAccount" ADD CONSTRAINT "InstagramAccount_connectionId_fkey" FOREIGN KEY ("connectionId") REFERENCES "InstagramConnection"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "InstagramInsightSnapshot" ADD CONSTRAINT "InstagramInsightSnapshot_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "InstagramInsightSnapshot" ADD CONSTRAINT "InstagramInsightSnapshot_instagramAccountId_fkey" FOREIGN KEY ("instagramAccountId") REFERENCES "InstagramAccount"("id") ON DELETE CASCADE ON UPDATE CASCADE;
