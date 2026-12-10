-- Phase 1B Additive Migration:
-- 1. Add LocationAccessMode enum and OrganizationMembership.locationAccessMode so
--    zero selected locations cleanly enforces deny-by-default under SELECTED_LOCATIONS
--    and newly synchronized GBP locations behave deterministically.
-- 2. Add sessionVersion to User and PlatformAdmin so permission/role/business/location
--    revocation and administrator-initiated resets invalidate existing access JWTs immediately.

CREATE TYPE "LocationAccessMode" AS ENUM ('ALL_LOCATIONS', 'SELECTED_LOCATIONS');

ALTER TABLE "PlatformAdmin"
  ADD COLUMN "sessionVersion" INTEGER NOT NULL DEFAULT 1;

ALTER TABLE "User"
  ADD COLUMN "sessionVersion" INTEGER NOT NULL DEFAULT 1;

ALTER TABLE "OrganizationMembership"
  ADD COLUMN "locationAccessMode" "LocationAccessMode" NOT NULL DEFAULT 'ALL_LOCATIONS';
