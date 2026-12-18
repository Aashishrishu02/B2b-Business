-- CreateEnum: ReportType, ReportScheduleFrequency, ReportRunStatus (Phase 3D - Reports, additive-only)
CREATE TYPE "ReportType" AS ENUM ('GBP_PERFORMANCE', 'REVIEWS', 'WEBSITE_ANALYTICS', 'SEARCH_CONSOLE', 'COMBINED_BUSINESS');
CREATE TYPE "ReportScheduleFrequency" AS ENUM ('NONE', 'ONCE', 'WEEKLY', 'MONTHLY');
CREATE TYPE "ReportRunStatus" AS ENUM ('QUEUED', 'RUNNING', 'COMPLETED', 'PARTIAL', 'FAILED');

-- CreateTable: LocationSearchKeyword (GBP Search Keywords monthly impressions breakdown)
CREATE TABLE "LocationSearchKeyword" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "locationId" UUID NOT NULL,
    "monthYear" TEXT NOT NULL,
    "searchKeyword" TEXT NOT NULL,
    "impressions" INTEGER NOT NULL,
    "isThresholded" BOOLEAN NOT NULL DEFAULT false,
    "syncedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LocationSearchKeyword_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "LocationSearchKeyword_locationId_monthYear_searchKeyword_key" ON "LocationSearchKeyword"("locationId", "monthYear", "searchKeyword");
CREATE INDEX "LocationSearchKeyword_organizationId_locationId_monthYear_idx" ON "LocationSearchKeyword"("organizationId", "locationId", "monthYear");
CREATE INDEX "LocationSearchKeyword_organizationId_impressions_idx" ON "LocationSearchKeyword"("organizationId", "impressions" DESC);

ALTER TABLE "LocationSearchKeyword" ADD CONSTRAINT "LocationSearchKeyword_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "LocationSearchKeyword" ADD CONSTRAINT "LocationSearchKeyword_locationId_fkey" FOREIGN KEY ("locationId") REFERENCES "Location"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- CreateTable: ReportDefinition
CREATE TABLE "ReportDefinition" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "locationId" UUID,
    "createdByUserId" UUID,
    "createdByAdminId" UUID,
    "creatorActorType" "AuditActorType" NOT NULL DEFAULT 'USER',
    "title" TEXT NOT NULL,
    "description" TEXT,
    "category" TEXT NOT NULL DEFAULT 'executive',
    "reportType" "ReportType" NOT NULL,
    "datePreset" TEXT NOT NULL DEFAULT '30d',
    "customStartDate" TEXT,
    "customEndDate" TEXT,
    "scheduleFrequency" "ReportScheduleFrequency" NOT NULL DEFAULT 'NONE',
    "timezone" TEXT NOT NULL DEFAULT 'UTC',
    "scheduleDayOfWeek" INTEGER,
    "scheduleDayOfMonth" INTEGER,
    "scheduleHourUtc" INTEGER NOT NULL DEFAULT 8,
    "scheduleMinuteUtc" INTEGER NOT NULL DEFAULT 0,
    "runOnceAt" TIMESTAMP(3),
    "nextRunAt" TIMESTAMP(3),
    "lastRunAt" TIMESTAMP(3),
    "lastStatus" "ReportRunStatus",
    "lastError" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ReportDefinition_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "ReportDefinition_organizationId_isActive_reportType_idx" ON "ReportDefinition"("organizationId", "isActive", "reportType");
CREATE INDEX "ReportDefinition_organizationId_scheduleFrequency_isActive_idx" ON "ReportDefinition"("organizationId", "scheduleFrequency", "isActive");
CREATE INDEX "ReportDefinition_scheduleFrequency_isActive_nextRunAt_idx" ON "ReportDefinition"("scheduleFrequency", "isActive", "nextRunAt");

ALTER TABLE "ReportDefinition" ADD CONSTRAINT "ReportDefinition_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ReportDefinition" ADD CONSTRAINT "ReportDefinition_locationId_fkey" FOREIGN KEY ("locationId") REFERENCES "Location"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "ReportDefinition" ADD CONSTRAINT "ReportDefinition_createdByUserId_fkey" FOREIGN KEY ("createdByUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "ReportDefinition" ADD CONSTRAINT "ReportDefinition_createdByAdminId_fkey" FOREIGN KEY ("createdByAdminId") REFERENCES "PlatformAdmin"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- CreateTable: ReportRun
CREATE TABLE "ReportRun" (
    "id" UUID NOT NULL,
    "reportDefinitionId" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "locationId" UUID,
    "triggeredByUserId" UUID,
    "triggeredByAdminId" UUID,
    "triggerSource" TEXT NOT NULL DEFAULT 'MANUAL',
    "status" "ReportRunStatus" NOT NULL DEFAULT 'QUEUED',
    "startDate" TEXT NOT NULL,
    "endDate" TEXT NOT NULL,
    "payloadJson" JSONB,
    "partialSources" TEXT[],
    "summaryText" TEXT,
    "jobId" TEXT,
    "errorMessage" TEXT,
    "startedAt" TIMESTAMP(3),
    "completedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ReportRun_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "ReportRun_reportDefinitionId_createdAt_idx" ON "ReportRun"("reportDefinitionId", "createdAt" DESC);
CREATE INDEX "ReportRun_organizationId_status_createdAt_idx" ON "ReportRun"("organizationId", "status", "createdAt" DESC);

ALTER TABLE "ReportRun" ADD CONSTRAINT "ReportRun_reportDefinitionId_fkey" FOREIGN KEY ("reportDefinitionId") REFERENCES "ReportDefinition"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ReportRun" ADD CONSTRAINT "ReportRun_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ReportRun" ADD CONSTRAINT "ReportRun_locationId_fkey" FOREIGN KEY ("locationId") REFERENCES "Location"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "ReportRun" ADD CONSTRAINT "ReportRun_triggeredByUserId_fkey" FOREIGN KEY ("triggeredByUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "ReportRun" ADD CONSTRAINT "ReportRun_triggeredByAdminId_fkey" FOREIGN KEY ("triggeredByAdminId") REFERENCES "PlatformAdmin"("id") ON DELETE SET NULL ON UPDATE CASCADE;
