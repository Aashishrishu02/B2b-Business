# Meridian GBP — Phase 3C Implementation Report (Google Search Console Integration)

**Module:** Module 9 — Google Search Console  
**Status:** LOCALLY ACCEPTED (all unit, security/permission, build, lint, frontend unit, and targeted browser QA checks pass; live Google Search Console API calls & live PostgreSQL integration tests require non-sandboxed network/DB connectivity).  
**Scope Compliance:** Phase 3C only. Existing GBP, GA4, AI workflows, and billing systems remain intact. Reports, Ranking, and Instagram remain disabled (`implemented: false`).

---

## 1. Implementation Summary

### Permissions & Catalog (`server/src/common/constants/permissions.constants.ts`)
- Enabled the `search_console` module (`implemented: true`) for existing keys `SEARCH_CONSOLE_VIEW` (`search_console.view`) and `SEARCH_CONSOLE_MANAGE` (`search_console.manage`), automatically granting Search Console access to `OWNER` / `ADMIN` / `PLATFORM_ADMIN` / `SUPER_ADMIN` while requiring explicit `UserPermissionGrant` overrides for `MANAGER` / `STAFF` / `VIEWER` / `PLATFORM_MANAGER`.

### Incremental OAuth (`server/src/google/google-oauth.service.ts`)
- Exported `GOOGLE_SEARCH_CONSOLE_READONLY_SCOPE` (`https://www.googleapis.com/auth/webmasters.readonly`).
- Updated `createAuthorizationUrl` so reconnections and incremental scope requests merge previously granted connection scopes (`GOOGLE_GBP_SCOPES` + existing `analytics.readonly` / `webmasters.readonly`) using `include_granted_scopes: true`.
- Scoped `getAuthorizedClient(..., { requiredScope })` to return `403 GSC_SCOPE_MISSING` cleanly without corrupting active GBP or GA4 connections.

### Search Console Backend (`server/src/search-console/`)
- **API Client (`search-console-api-client.service.ts`):**
  - Calls official Google Webmasters / Search Console API v3 (`GET /webmasters/v3/sites`, `POST /webmasters/v3/sites/{encodedSiteUrl}/searchAnalytics/query`).
  - 15s timeout, 3x exponential jittered retries honoring `Retry-After` on `429`/`5xx`, `401` token revocation (`markReauthRequired`), and `403` scope/API-disabled/permission differentiation.
- **Service (`search-console.service.ts`):**
  - Enforces `SEARCH_CONSOLE_VIEW` for reading/reporting and `SEARCH_CONSOLE_VIEW` + `SEARCH_CONSOLE_MANAGE` for OAuth connect, site discovery, mapping, updates, and disconnection.
  - Enforces `TenantAccessPolicyService` (`ALL_LOCATIONS` vs `SELECTED_LOCATIONS`) and cross-tenant `organizationId` isolation.
  - Verifies site ownership & blocks unverified properties (`siteUnverifiedUser`) during mapping.
  - Computes aggregate CTR strictly as `clicks / impressions`, preserves `position = null` when impressions are `0`, computes exact equal-length previous-period deltas (inverted sign for rank position improvement), handles `discover`/`googleNews` query-dimension non-support honestly (`supported: false`), and documents ~48h GSC indexing latency (`dataState: 'final' | 'all'`).
  - Implements tenant/site-scoped Redis caching (`gsc:v1:org:{organizationId}:site:{hash}:...`, 180s TTL + `ANALYTICS_CACHE_VERSION_KEY` invalidation) and in-flight request deduplication.
- **Validation DTOs (`dto/search-console.dto.ts`):**
  - Validates Domain (`sc-domain:...`) & URL-prefix (`https://...`) sites, UUIDs, search types (`web`, `image`, `video`, `news`, `discover`, `googleNews`), dimensions (`query`, `page`, `country`, `device`, `date`), sorting, pagination, filters, and rejects unknown fields (`forbidNonWhitelisted: true`).

### Search Console Frontend (`frontend/`)
- **`SearchConsolePage.tsx` (`/search-console`):**
  - Unified Business Workspace (`tenant`) & Platform Admin (`platform`) view gated by `SEARCH_CONSOLE_VIEW`.
  - Features connection status badges, missing-scope incremental OAuth & reconnect CTAs, Discover & Map Site modal (Domain & URL-prefix properties, permission level badges, business/location assignment, default toggle, disconnect), property selector, `7D`/`28D`/`90D`/custom date presets, `searchType` selector, `Include fresh data` toggle (`dataState=all`), query/page/device filters, 4 KPI cards with previous-period deltas, interactive daily performance line chart with metric selection toggles (`Clicks`, `Impressions`, `Avg. CTR (%)`, `Avg. Position`), and searchable/sortable/paginated `Queries`, `Pages`, `Countries`, `Devices`, and `Dates` tabs.
  - Wired into [UnifiedShell.tsx](file:///Users/ashishkumar/Desktop/B2B/frontend/src/components/layout/UnifiedShell.tsx), [App.tsx](file:///Users/ashishkumar/Desktop/B2B/frontend/src/App.tsx), and [workspace-routes.ts](file:///Users/ashishkumar/Desktop/B2B/frontend/src/workspace-routes.ts).

---

## 2. API Endpoints Implemented

Both Business (`/api/v1/search-console/*`, `OrganizationMemberGuard` + `x-organization-id`) and Platform Admin (`/api/v1/platform/search-console/:organizationId/*`, `PlatformAdminAuthGuard`) expose:

| Method | Endpoint | Permission Required | Purpose |
| :--- | :--- | :--- | :--- |
| `GET` | `/status` | `search_console.view` | OAuth config status, `webmasters.readonly` state, mapped sites |
| `GET` | `/connect` | `search_console.view` + `search_console.manage` | Generate incremental OAuth URL preserving GBP & GA4 scopes |
| `GET` | `/connections/:connectionId/authorize` | `search_console.view` + `search_console.manage` | Authorize Search Console scope for a specific connection |
| `GET` | `/discover` | `search_console.view` + `search_console.manage` | List accessible Domain & URL-prefix properties via `sites.list` |
| `GET` | `/properties` | `search_console.view` | List authorized mapped Search Console properties |
| `POST` | `/properties` | `search_console.view` + `search_console.manage` | Map verified site property to business or GBP location |
| `PATCH` | `/properties/:propertyMappingId` | `search_console.view` + `search_console.manage` | Update location mapping, default flag, or active status |
| `DELETE` | `/properties/:propertyMappingId` | `search_console.view` + `search_console.manage` | Disconnect Search Console site mapping & invalidate cache |
| `GET` | `/overview` | `search_console.view` | Totals (`clicks`, `impressions`, `ctr`, `position`), previous-period deltas, daily trend |
| `GET` | `/breakdown` | `search_console.view` | Searchable, sortable, paginated `query`/`page`/`country`/`device`/`date` rows |

---

## 3. Official Google Documentation Verification

Verified against Google Search Console / Webmasters API v3 (`developers.google.com/webmaster-tools/v1/`):
- **Sites API:** `GET https://www.googleapis.com/webmasters/v3/sites` returning `siteUrl` (`sc-domain:...` or `https://...`) and `permissionLevel` (`siteOwner`, `siteFullUser`, `siteRestrictedUser`, `siteUnverifiedUser`).
- **Search Analytics API:** `POST https://www.googleapis.com/webmasters/v3/sites/{siteUrl}/searchAnalytics/query` supporting `dimensions` (`query`, `page`, `country`, `device`, `date`), `type` (`web`, `image`, `video`, `news`, `discover`, `googleNews`), `dataState` (`final` | `all`), `dimensionFilterGroups` (`groupType: 'and'`), `rowLimit`, and returning `clicks`, `impressions`, `ctr`, `position`, and `responseAggregationType`.

---

## 4. Schema & Migration

- **Model (`server/prisma/schema.prisma`):** `GoogleSearchConsoleProperty` (`id`, `organizationId`, `locationId?`, `googleConnectionId`, `siteUrl`, `propertyType`, `permissionLevel?`, `displayName`, `isDefault`, `isActive`, `lastSyncedAt?`, `lastError?`) with relations on `Organization`, `Location`, and `GoogleConnection`.
- **Additive Migration:** `server/prisma/migrations/20261218170000_phase3c_search_console/migration.sql` (validated with `npx prisma validate && npx prisma generate`).

---

## 5. Verification & Test Results

| Check | Outcome | Details |
| :--- | :--- | :--- |
| Prisma schema & client | **PASS** | `npx prisma validate && npx prisma generate` exited 0 |
| Search Console spec (`src/search-console/search-console.spec.ts`) | **PASS** | **8/8 tests passed** (incremental OAuth preserving GBP + GA4 scopes, `403 GSC_SCOPE_MISSING`, `429` retry + `401`/`403` mapping, `SEARCH_CONSOLE_VIEW`/`MANAGE` RBAC, unverified site blocking, `SELECTED_LOCATIONS` + cross-tenant isolation, aggregate CTR/delta math, Redis caching + in-flight deduplication, unsupported Discover query notice, custom date validation, strict DTO validation) |
| Full backend `src/` unit suite | **PASS** | `cd server && npx vitest run src/`: **35/35 files passed (238/238 tests passed)** |
| Backend lint & build | **PASS** | `npm run lint` (`oxlint --type-aware src/ test/`) & `npm run build` (`nest build`) exited 0 |
| Frontend lint, TS check & build | **PASS** | `npm --prefix frontend run lint && npm --prefix frontend run build` exited 0 |
| Frontend automated unit tests | **PASS** | `node --test frontend/tests/*.test.ts`: **11/11 passed** |
| Diff hygiene | **PASS** | `git diff --check -- ':!server/src/generated/prisma'` exited 0 |
| Targeted Browser QA | **PASS** | Verified `frontend/dist` (`127.0.0.1:4199`) with mock API (`127.0.0.1:5001`): login -> `/dashboard` -> `"Search Console"` sidebar link -> `/search-console`; 4 KPIs + previous-period deltas, interactive daily chart with metric selection toggles, `Queries`/`Pages`/`Countries`/`Devices`/`Dates` tabs, sorting/search/pagination, Discover unsupported-query honesty check, `7D`/`28D`/`90D`/custom presets, `Include fresh data` toggle, Discover & Map Site modal (Domain & URL-prefix), switching mapped property, missing-scope CTA (`Beta Clinic`), revoked-permission sidebar hiding + `Module Access Restricted` (`Gamma Restricted Studio`), Dark mode & `390x844` mobile layout with **0 console errors and 0 uncaught page errors**. |

---

## 6. Required Google Cloud Configuration

Before connecting live production customer domains to Google Search Console:
1. Enable **Google Search Console API** (`searchconsole.googleapis.com`) in the GCP project associated with `GOOGLE_CLIENT_ID`.
2. Add scope `https://www.googleapis.com/auth/webmasters.readonly` to the Google OAuth Consent Screen and submit for Google verification if serving external un-whitelisted users.
3. Run `npx prisma migrate deploy` (with `DIRECT_URL`) in staging/production when deploying the `20261218170000_phase3c_search_console` migration.
4. Target websites must be verified in Google Search Console (DNS TXT for `sc-domain:` properties or HTML/GSC verification for URL-prefix sites) under the connected Google account.
