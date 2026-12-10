-- AlterTable: Additive nullable business metadata columns on Organization
ALTER TABLE "Organization"
ADD COLUMN "category" TEXT,
ADD COLUMN "city" TEXT,
ADD COLUMN "contactEmail" TEXT,
ADD COLUMN "contactName" TEXT,
ADD COLUMN "contactPhone" TEXT,
ADD COLUMN "country" TEXT,
ADD COLUMN "notes" TEXT,
ADD COLUMN "websiteUrl" TEXT;
