-- CreateTable: LocationGroup (Phase 3G / Phase 3F.1 parity - additive-only)
CREATE TABLE "LocationGroup" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "color" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "LocationGroup_pkey" PRIMARY KEY ("id")
);

-- CreateTable: LocationGroupAssignment (additive-only join table)
CREATE TABLE "LocationGroupAssignment" (
    "id" UUID NOT NULL,
    "groupId" UUID NOT NULL,
    "locationId" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LocationGroupAssignment_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "LocationGroup_organizationId_name_key" ON "LocationGroup"("organizationId", "name");
CREATE INDEX "LocationGroup_organizationId_idx" ON "LocationGroup"("organizationId");
CREATE UNIQUE INDEX "LocationGroupAssignment_groupId_locationId_key" ON "LocationGroupAssignment"("groupId", "locationId");
CREATE INDEX "LocationGroupAssignment_locationId_idx" ON "LocationGroupAssignment"("locationId");

-- AddForeignKey
ALTER TABLE "LocationGroup" ADD CONSTRAINT "LocationGroup_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "LocationGroupAssignment" ADD CONSTRAINT "LocationGroupAssignment_groupId_fkey" FOREIGN KEY ("groupId") REFERENCES "LocationGroup"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "LocationGroupAssignment" ADD CONSTRAINT "LocationGroupAssignment_locationId_fkey" FOREIGN KEY ("locationId") REFERENCES "Location"("id") ON DELETE CASCADE ON UPDATE CASCADE;
