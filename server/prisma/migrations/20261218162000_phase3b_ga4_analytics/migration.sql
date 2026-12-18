-- CreateTable: GoogleAnalyticsProperty (Phase 3B - GA4 Integration, additive-only)
CREATE TABLE "GoogleAnalyticsProperty" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "locationId" UUID,
    "googleConnectionId" UUID NOT NULL,
    "propertyResource" TEXT NOT NULL,
    "propertyId" TEXT NOT NULL,
    "displayName" TEXT NOT NULL,
    "accountResource" TEXT,
    "accountDisplayName" TEXT,
    "timeZone" TEXT,
    "currencyCode" TEXT,
    "industryCategory" TEXT,
    "propertyType" TEXT,
    "isDefault" BOOLEAN NOT NULL DEFAULT false,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "lastSyncedAt" TIMESTAMP(3),
    "lastError" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "GoogleAnalyticsProperty_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "GoogleAnalyticsProperty_organizationId_propertyId_key" ON "GoogleAnalyticsProperty"("organizationId", "propertyId");

-- CreateIndex
CREATE INDEX "GoogleAnalyticsProperty_organizationId_isActive_idx" ON "GoogleAnalyticsProperty"("organizationId", "isActive");

-- CreateIndex
CREATE INDEX "GoogleAnalyticsProperty_organizationId_locationId_idx" ON "GoogleAnalyticsProperty"("organizationId", "locationId");

-- CreateIndex
CREATE INDEX "GoogleAnalyticsProperty_googleConnectionId_idx" ON "GoogleAnalyticsProperty"("googleConnectionId");

-- AddForeignKey
ALTER TABLE "GoogleAnalyticsProperty" ADD CONSTRAINT "GoogleAnalyticsProperty_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GoogleAnalyticsProperty" ADD CONSTRAINT "GoogleAnalyticsProperty_locationId_fkey" FOREIGN KEY ("locationId") REFERENCES "Location"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GoogleAnalyticsProperty" ADD CONSTRAINT "GoogleAnalyticsProperty_googleConnectionId_fkey" FOREIGN KEY ("googleConnectionId") REFERENCES "GoogleConnection"("id") ON DELETE CASCADE ON UPDATE CASCADE;
