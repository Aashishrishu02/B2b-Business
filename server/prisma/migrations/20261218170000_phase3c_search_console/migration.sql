-- CreateTable: GoogleSearchConsoleProperty (Phase 3C - Google Search Console, additive-only)
CREATE TABLE "GoogleSearchConsoleProperty" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "locationId" UUID,
    "googleConnectionId" UUID NOT NULL,
    "siteUrl" TEXT NOT NULL,
    "propertyType" TEXT NOT NULL,
    "permissionLevel" TEXT,
    "displayName" TEXT NOT NULL,
    "isDefault" BOOLEAN NOT NULL DEFAULT false,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "lastSyncedAt" TIMESTAMP(3),
    "lastError" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "GoogleSearchConsoleProperty_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "GoogleSearchConsoleProperty_organizationId_siteUrl_key" ON "GoogleSearchConsoleProperty"("organizationId", "siteUrl");

-- CreateIndex
CREATE INDEX "GoogleSearchConsoleProperty_organizationId_isActive_idx" ON "GoogleSearchConsoleProperty"("organizationId", "isActive");

-- CreateIndex
CREATE INDEX "GoogleSearchConsoleProperty_organizationId_locationId_idx" ON "GoogleSearchConsoleProperty"("organizationId", "locationId");

-- CreateIndex
CREATE INDEX "GoogleSearchConsoleProperty_googleConnectionId_idx" ON "GoogleSearchConsoleProperty"("googleConnectionId");

-- AddForeignKey
ALTER TABLE "GoogleSearchConsoleProperty" ADD CONSTRAINT "GoogleSearchConsoleProperty_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GoogleSearchConsoleProperty" ADD CONSTRAINT "GoogleSearchConsoleProperty_locationId_fkey" FOREIGN KEY ("locationId") REFERENCES "Location"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GoogleSearchConsoleProperty" ADD CONSTRAINT "GoogleSearchConsoleProperty_googleConnectionId_fkey" FOREIGN KEY ("googleConnectionId") REFERENCES "GoogleConnection"("id") ON DELETE CASCADE ON UPDATE CASCADE;
