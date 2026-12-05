-- CreateEnum
CREATE TYPE "SyncJobType" AS ENUM ('ACCOUNTS_SYNC', 'LOCATIONS_SYNC', 'PROFILE_SYNC', 'REVIEWS_SYNC', 'MEDIA_SYNC', 'POSTS_SYNC', 'PERFORMANCE_SYNC', 'FULL_SYNC');

-- CreateEnum
CREATE TYPE "SyncJobStatus" AS ENUM ('QUEUED', 'RUNNING', 'COMPLETED', 'PARTIAL', 'FAILED');

-- CreateEnum
CREATE TYPE "PerformanceMetricType" AS ENUM ('BUSINESS_IMPRESSIONS_DESKTOP_MAPS', 'BUSINESS_IMPRESSIONS_DESKTOP_SEARCH', 'BUSINESS_IMPRESSIONS_MOBILE_MAPS', 'BUSINESS_IMPRESSIONS_MOBILE_SEARCH', 'WEBSITE_CLICKS', 'CALL_CLICKS', 'BUSINESS_DIRECTION_REQUESTS', 'BUSINESS_CONVERSATIONS', 'BUSINESS_BOOKINGS', 'BUSINESS_FOOD_ORDERS', 'BUSINESS_FOOD_MENU_CLICKS');

-- AlterTable
ALTER TABLE "GoogleAccount" ADD COLUMN     "accountNumber" TEXT,
ADD COLUMN     "accountType" TEXT,
ADD COLUMN     "googleConnectionId" UUID,
ADD COLUMN     "lastSyncError" TEXT,
ADD COLUMN     "lastSyncedAt" TIMESTAMP(3),
ADD COLUMN     "metadata" JSONB,
ADD COLUMN     "permissionLevel" TEXT,
ADD COLUMN     "role" TEXT,
ADD COLUMN     "verificationState" TEXT,
ADD COLUMN     "vettedState" TEXT;

-- AlterTable
ALTER TABLE "Location" ADD COLUMN     "additionalCategories" JSONB,
ADD COLUMN     "additionalPhones" TEXT[],
ADD COLUMN     "attributes" JSONB,
ADD COLUMN     "averageRating" DOUBLE PRECISION,
ADD COLUMN     "description" TEXT,
ADD COLUMN     "languageCode" TEXT,
ADD COLUMN     "lastProfileSyncAt" TIMESTAMP(3),
ADD COLUMN     "lastSyncError" TEXT,
ADD COLUMN     "latitude" DOUBLE PRECISION,
ADD COLUMN     "longitude" DOUBLE PRECISION,
ADD COLUMN     "metadata" JSONB,
ADD COLUMN     "openInfo" JSONB,
ADD COLUMN     "phoneNumber" TEXT,
ADD COLUMN     "regularHours" JSONB,
ADD COLUMN     "serviceArea" JSONB,
ADD COLUMN     "specialHours" JSONB,
ADD COLUMN     "storeCode" TEXT,
ADD COLUMN     "storefrontAddress" JSONB,
ADD COLUMN     "totalReviewCount" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "websiteUri" TEXT;

-- AlterTable
ALTER TABLE "Review" ADD COLUMN     "googleReviewName" TEXT,
ADD COLUMN     "isAnonymous" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "organizationId" UUID,
ADD COLUMN     "publishedReplyUpdatedAt" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "GoogleConnection" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "connectedByUserId" UUID,
    "googleSubjectId" TEXT NOT NULL,
    "googleEmail" TEXT,
    "accessTokenEncrypted" TEXT,
    "refreshTokenEncrypted" TEXT,
    "accessTokenExpiresAt" TIMESTAMP(3),
    "scopes" TEXT[],
    "status" "GoogleConnectionStatus" NOT NULL DEFAULT 'ACTIVE',
    "lastError" TEXT,
    "connectedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastRefreshedAt" TIMESTAMP(3),
    "disconnectedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "GoogleConnection_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ReviewReply" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "reviewId" UUID NOT NULL,
    "authorUserId" UUID,
    "comment" TEXT NOT NULL,
    "status" "ReviewStatus" NOT NULL DEFAULT 'APPROVED',
    "googleUpdatedAt" TIMESTAMP(3),
    "publishedAt" TIMESTAMP(3),
    "errorMessage" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ReviewReply_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BusinessMedia" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "locationId" UUID NOT NULL,
    "googleMediaName" TEXT NOT NULL,
    "mediaFormat" TEXT NOT NULL,
    "category" TEXT,
    "googleUrl" TEXT,
    "thumbnailUrl" TEXT,
    "description" TEXT,
    "widthPx" INTEGER,
    "heightPx" INTEGER,
    "googleCreatedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "BusinessMedia_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BusinessPost" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "locationId" UUID NOT NULL,
    "googlePostName" TEXT NOT NULL,
    "topicType" TEXT,
    "state" TEXT,
    "languageCode" TEXT,
    "summary" TEXT,
    "searchUrl" TEXT,
    "callToAction" JSONB,
    "media" JSONB,
    "googleCreatedAt" TIMESTAMP(3),
    "googleUpdatedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "BusinessPost_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LocationPerformance" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "locationId" UUID NOT NULL,
    "metricType" "PerformanceMetricType" NOT NULL,
    "metricDate" DATE NOT NULL,
    "value" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "LocationPerformance_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SyncJob" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "googleConnectionId" UUID,
    "locationId" UUID,
    "triggeredByUserId" UUID,
    "bullmqJobId" TEXT,
    "jobType" "SyncJobType" NOT NULL,
    "status" "SyncJobStatus" NOT NULL DEFAULT 'QUEUED',
    "itemsProcessed" INTEGER NOT NULL DEFAULT 0,
    "errorMessage" TEXT,
    "metadata" JSONB,
    "startedAt" TIMESTAMP(3),
    "completedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SyncJob_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "GoogleConnection_organizationId_status_idx" ON "GoogleConnection"("organizationId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "GoogleConnection_organizationId_googleSubjectId_key" ON "GoogleConnection"("organizationId", "googleSubjectId");

-- CreateIndex
CREATE INDEX "ReviewReply_organizationId_createdAt_idx" ON "ReviewReply"("organizationId", "createdAt");

-- CreateIndex
CREATE INDEX "ReviewReply_reviewId_createdAt_idx" ON "ReviewReply"("reviewId", "createdAt");

-- CreateIndex
CREATE INDEX "BusinessMedia_organizationId_locationId_idx" ON "BusinessMedia"("organizationId", "locationId");

-- CreateIndex
CREATE UNIQUE INDEX "BusinessMedia_locationId_googleMediaName_key" ON "BusinessMedia"("locationId", "googleMediaName");

-- CreateIndex
CREATE INDEX "BusinessPost_organizationId_locationId_idx" ON "BusinessPost"("organizationId", "locationId");

-- CreateIndex
CREATE UNIQUE INDEX "BusinessPost_locationId_googlePostName_key" ON "BusinessPost"("locationId", "googlePostName");

-- CreateIndex
CREATE INDEX "LocationPerformance_organizationId_metricDate_idx" ON "LocationPerformance"("organizationId", "metricDate");

-- CreateIndex
CREATE INDEX "LocationPerformance_locationId_metricDate_idx" ON "LocationPerformance"("locationId", "metricDate");

-- CreateIndex
CREATE UNIQUE INDEX "LocationPerformance_locationId_metricType_metricDate_key" ON "LocationPerformance"("locationId", "metricType", "metricDate");

-- CreateIndex
CREATE INDEX "SyncJob_organizationId_createdAt_idx" ON "SyncJob"("organizationId", "createdAt");

-- CreateIndex
CREATE INDEX "SyncJob_locationId_jobType_createdAt_idx" ON "SyncJob"("locationId", "jobType", "createdAt");

-- CreateIndex
CREATE INDEX "SyncJob_status_createdAt_idx" ON "SyncJob"("status", "createdAt");

-- CreateIndex
CREATE INDEX "GoogleAccount_googleConnectionId_idx" ON "GoogleAccount"("googleConnectionId");

-- CreateIndex
CREATE INDEX "Review_organizationId_status_googleCreatedAt_idx" ON "Review"("organizationId", "status", "googleCreatedAt");

-- AddForeignKey
ALTER TABLE "GoogleConnection" ADD CONSTRAINT "GoogleConnection_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GoogleConnection" ADD CONSTRAINT "GoogleConnection_connectedByUserId_fkey" FOREIGN KEY ("connectedByUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GoogleAccount" ADD CONSTRAINT "GoogleAccount_googleConnectionId_fkey" FOREIGN KEY ("googleConnectionId") REFERENCES "GoogleConnection"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Review" ADD CONSTRAINT "Review_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReviewReply" ADD CONSTRAINT "ReviewReply_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReviewReply" ADD CONSTRAINT "ReviewReply_reviewId_fkey" FOREIGN KEY ("reviewId") REFERENCES "Review"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReviewReply" ADD CONSTRAINT "ReviewReply_authorUserId_fkey" FOREIGN KEY ("authorUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BusinessMedia" ADD CONSTRAINT "BusinessMedia_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BusinessMedia" ADD CONSTRAINT "BusinessMedia_locationId_fkey" FOREIGN KEY ("locationId") REFERENCES "Location"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BusinessPost" ADD CONSTRAINT "BusinessPost_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BusinessPost" ADD CONSTRAINT "BusinessPost_locationId_fkey" FOREIGN KEY ("locationId") REFERENCES "Location"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LocationPerformance" ADD CONSTRAINT "LocationPerformance_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LocationPerformance" ADD CONSTRAINT "LocationPerformance_locationId_fkey" FOREIGN KEY ("locationId") REFERENCES "Location"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SyncJob" ADD CONSTRAINT "SyncJob_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SyncJob" ADD CONSTRAINT "SyncJob_googleConnectionId_fkey" FOREIGN KEY ("googleConnectionId") REFERENCES "GoogleConnection"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SyncJob" ADD CONSTRAINT "SyncJob_locationId_fkey" FOREIGN KEY ("locationId") REFERENCES "Location"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SyncJob" ADD CONSTRAINT "SyncJob_triggeredByUserId_fkey" FOREIGN KEY ("triggeredByUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
