-- CreateEnum: Ranking enums (Phase 3E - Local Search Ranking, additive-only)
CREATE TYPE "RankingDeviceType" AS ENUM ('DESKTOP', 'MOBILE');
CREATE TYPE "RankingCheckFrequency" AS ENUM ('MANUAL', 'DAILY', 'WEEKLY', 'MONTHLY');
CREATE TYPE "RankingTaskStatus" AS ENUM ('QUEUED', 'RUNNING', 'COMPLETED', 'PARTIAL', 'FAILED', 'PROVIDER_UNCONFIGURED');
CREATE TYPE "RankingProviderType" AS ENUM ('NONE', 'DATAFORSEO', 'SERPAPI', 'BRIGHTLOCAL', 'MOCK');

-- CreateTable: RankingProject
CREATE TABLE "RankingProject" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "locationId" UUID,
    "createdByUserId" UUID,
    "createdByAdminId" UUID,
    "creatorActorType" "AuditActorType" NOT NULL DEFAULT 'USER',
    "projectName" TEXT NOT NULL,
    "businessType" TEXT NOT NULL,
    "websiteDomain" TEXT NOT NULL,
    "googleRegion" TEXT NOT NULL DEFAULT 'google.com',
    "languageCode" TEXT NOT NULL DEFAULT 'en',
    "countryCode" TEXT NOT NULL DEFAULT 'us',
    "deviceType" "RankingDeviceType" NOT NULL DEFAULT 'MOBILE',
    "searchLocation" TEXT NOT NULL,
    "latitude" DOUBLE PRECISION,
    "longitude" DOUBLE PRECISION,
    "checkFrequency" "RankingCheckFrequency" NOT NULL DEFAULT 'MANUAL',
    "timezone" TEXT NOT NULL DEFAULT 'UTC',
    "nextCheckAt" TIMESTAMP(3),
    "lastCheckedAt" TIMESTAMP(3),
    "lastTaskStatus" "RankingTaskStatus",
    "lastError" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "RankingProject_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "RankingProject_organizationId_isActive_idx" ON "RankingProject"("organizationId", "isActive");
CREATE INDEX "RankingProject_organizationId_locationId_idx" ON "RankingProject"("organizationId", "locationId");
CREATE INDEX "RankingProject_checkFrequency_isActive_nextCheckAt_idx" ON "RankingProject"("checkFrequency", "isActive", "nextCheckAt");

ALTER TABLE "RankingProject" ADD CONSTRAINT "RankingProject_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "RankingProject" ADD CONSTRAINT "RankingProject_locationId_fkey" FOREIGN KEY ("locationId") REFERENCES "Location"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "RankingProject" ADD CONSTRAINT "RankingProject_createdByUserId_fkey" FOREIGN KEY ("createdByUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "RankingProject" ADD CONSTRAINT "RankingProject_createdByAdminId_fkey" FOREIGN KEY ("createdByAdminId") REFERENCES "PlatformAdmin"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- CreateTable: RankingKeyword
CREATE TABLE "RankingKeyword" (
    "id" UUID NOT NULL,
    "projectId" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "keyword" TEXT NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "currentPosition" INTEGER,
    "previousPosition" INTEGER,
    "positionChange" INTEGER,
    "bestPosition" INTEGER,
    "localPackPosition" INTEGER,
    "matchedUrl" TEXT,
    "providerName" "RankingProviderType",
    "lastCheckedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "RankingKeyword_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "RankingKeyword_projectId_keyword_key" ON "RankingKeyword"("projectId", "keyword");
CREATE INDEX "RankingKeyword_organizationId_projectId_isActive_idx" ON "RankingKeyword"("organizationId", "projectId", "isActive");

ALTER TABLE "RankingKeyword" ADD CONSTRAINT "RankingKeyword_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "RankingProject"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "RankingKeyword" ADD CONSTRAINT "RankingKeyword_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- CreateTable: RankingTask
CREATE TABLE "RankingTask" (
    "id" UUID NOT NULL,
    "projectId" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "triggerSource" TEXT NOT NULL DEFAULT 'MANUAL',
    "providerName" "RankingProviderType" NOT NULL DEFAULT 'NONE',
    "status" "RankingTaskStatus" NOT NULL DEFAULT 'QUEUED',
    "keywordsTotal" INTEGER NOT NULL DEFAULT 0,
    "keywordsChecked" INTEGER NOT NULL DEFAULT 0,
    "keywordsFailed" INTEGER NOT NULL DEFAULT 0,
    "jobId" TEXT,
    "errorMessage" TEXT,
    "startedAt" TIMESTAMP(3),
    "completedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "RankingTask_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "RankingTask_projectId_createdAt_idx" ON "RankingTask"("projectId", "createdAt" DESC);
CREATE INDEX "RankingTask_organizationId_status_createdAt_idx" ON "RankingTask"("organizationId", "status", "createdAt" DESC);

ALTER TABLE "RankingTask" ADD CONSTRAINT "RankingTask_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "RankingProject"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "RankingTask" ADD CONSTRAINT "RankingTask_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- CreateTable: RankingCheckResult
CREATE TABLE "RankingCheckResult" (
    "id" UUID NOT NULL,
    "taskId" UUID,
    "projectId" UUID NOT NULL,
    "keywordId" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "checkedDate" TEXT NOT NULL,
    "checkedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "position" INTEGER,
    "previousPosition" INTEGER,
    "positionChange" INTEGER,
    "localPackPosition" INTEGER,
    "matchedUrl" TEXT,
    "checkUrl" TEXT,
    "providerName" "RankingProviderType" NOT NULL DEFAULT 'NONE',
    "isMockData" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "RankingCheckResult_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "RankingCheckResult_projectId_checkedDate_idx" ON "RankingCheckResult"("projectId", "checkedDate");
CREATE INDEX "RankingCheckResult_keywordId_checkedAt_idx" ON "RankingCheckResult"("keywordId", "checkedAt" DESC);
CREATE INDEX "RankingCheckResult_organizationId_projectId_idx" ON "RankingCheckResult"("organizationId", "projectId");

ALTER TABLE "RankingCheckResult" ADD CONSTRAINT "RankingCheckResult_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES "RankingTask"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "RankingCheckResult" ADD CONSTRAINT "RankingCheckResult_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "RankingProject"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "RankingCheckResult" ADD CONSTRAINT "RankingCheckResult_keywordId_fkey" FOREIGN KEY ("keywordId") REFERENCES "RankingKeyword"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "RankingCheckResult" ADD CONSTRAINT "RankingCheckResult_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;
