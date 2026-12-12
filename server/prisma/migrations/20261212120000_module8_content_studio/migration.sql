ALTER TABLE "BusinessPost" ADD COLUMN "studioData" JSONB, ADD COLUMN "scheduledAt" TIMESTAMP(3), ADD COLUMN "demoPublished" BOOLEAN NOT NULL DEFAULT false;
CREATE TABLE "BusinessBrandProfile" ("id" UUID PRIMARY KEY,"organizationId" UUID NOT NULL UNIQUE,"data" JSONB NOT NULL,"updatedAt" TIMESTAMP(3) NOT NULL);
CREATE TABLE "PostAutoSettings" ("id" UUID PRIMARY KEY,"organizationId" UUID NOT NULL,"locationId" UUID NOT NULL UNIQUE,"data" JSONB NOT NULL,"updatedAt" TIMESTAMP(3) NOT NULL);
CREATE TABLE "MediaAsset" ("id" UUID PRIMARY KEY,"organizationId" UUID NOT NULL,"locationId" UUID NOT NULL,"filename" TEXT NOT NULL,"mimeType" TEXT NOT NULL,"size" INTEGER NOT NULL,"storageKey" TEXT NOT NULL UNIQUE,"createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP);
CREATE INDEX "MediaAsset_organizationId_locationId_idx" ON "MediaAsset"("organizationId","locationId");
