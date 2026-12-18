# Meridian GBP — Phase 3B Implementation Report (Google Analytics GA4)

**Module:** Module 8 — Website Analytics (Google Analytics 4)  
**Status:** LOCALLY ACCEPTED (all unit, security/permission, build, lint, frontend unit, and targeted browser QA checks pass; live GCP GA4 API & live PostgreSQL integration tests require non-sandboxed network/DB access).  
**Scope Compliance:** Phase 3B only. Existing GBP workflows, AI systems, billing logic, production database, and deployment state were preserved untouched. No Search Console, Reports, Ranking, or Instagram modules were enabled prematurely.

---

## 1. Implemented Features

### Backend (`server/`)
- **Incremental OAuth (`server/src/google/google-oauth.service.ts`)**
  - Added `GOOGLE_ANALYTICS_READONLY_SCOPE` (`https://www.googleapis.com/auth/analytics.readonly`) while preserving existing GBP scopes (`GOOGLE_GBP_SCOPES`) and incremental authorization (`include_granted_scopes: true`).
  - Added `extraScopes` support on `createAuthorizationUrl` and stored `requestedScopes` in Redis OAuth state.
  - Added `options?: { requiredScope?: string }` to `getAuthorizedClient`: connections without `analytics.readonly` throw `403 Forbidden` (`code: GA4_SCOPE_MISSING`) **without** corrupting or flagging existing active GBP connections as `REAUTH_REQUIRED`.
- **Official GA4 Admin & Data API Client (`server/src/ga4/ga4-api-client.service.ts`)**
  - Google Analytics Admin API v1beta: `GET /v1beta/accountSummaries` (paginated) & `GET /v1beta/properties/{propertyId}`.
  - Google Analytics Data API v1beta: `POST /v1beta/properties/{propertyId}:runReport` & `:runRealtimeReport`.
  - Enforces 15s request timeouts (`AbortController`), exponential jittered retries (3 attempts, honoring `Retry-After`) for `429` / `5xx`, `401` token revocation handling (`markReauthRequired`), and differentiated `403` errors (`GA4_SCOPE_MISSING`, `GA4_API_DISABLED`, `GA4_PERMISSION_DENIED`).
- **GA4 Service & Tenant/Location Security (`server/src/ga4/ga4.service.ts`)**
  - Enforces `ANALYTICS_GOOGLE` for viewing and `ANALYTICS_GOOGLE` + `LOCATIONS_MANAGE_CONNECTIONS` for OAuth connect, discovery, mapping, updating, and removing GA4 property links.
  - Enforces `TenantAccessPolicyService` boundaries (`ALL_LOCATIONS` vs `SELECTED_LOCATIONS`) on business and location-mapped properties plus cross-tenant `organizationId` isolation on every query.
  - Validates custom date ranges (`from <= to`, max 366 days).
  - Implements tenant-scoped + property-scoped Redis caching (`ga4:v1:org:{organizationId}:prop:{propertyId}:...` at 180s historical / 25s realtime TTL, invalidated via `ANALYTICS_CACHE_VERSION_KEY` on mapping mutations) and in-flight request deduplication (`inFlight` Map).
  - Gracefully handles unavailable or privacy-thresholded GA4 demographics (`demographics.available`, `demographics.thresholded`, `subjectToThresholding`) without fabricating data.
- **Strict Validation DTOs (`server/src/ga4/dto/ga4.dto.ts`)**
  - Strict `class-validator` DTOs compatible with global `ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true })`.

### Frontend (`frontend/`)
- **Website Analytics Dashboard (`frontend/src/pages/ga4/WebsiteAnalyticsPage.tsx`)**
  - Unified component supporting both Business Workspace (`tenant`) and Platform Operator (`platform`) modes via shared session/auth contexts.
  - **Connection & Mapping Flows:** Live connection status badge, incremental GA4 OAuth authorization & Google reconnect banners/CTAs, and interactive **Discover & Map GA4 Properties** modal supporting business-wide or individual GBP location assignment, default selection, and removal.
  - **KPIs & Date Ranges:** `7D`, `30D`, `90D`, and validated `Custom` (`from`/`to`) ranges across 8 KPIs (Total Users, New Users, Returning Users with explicit unavailable fallback, Sessions, Engagement Rate, Avg. Engagement Time, Property-Currency Revenue, Page/Screen Views).
  - **Interactive Charts & Breakdowns:** Historical Users & Sessions (`MultiSeriesLineChart`), Revenue (`SingleSeriesChart`), Device Audience distribution, tabbed Country & City geography tables, Age-Group Demographics with explicit thresholding/unavailable notices, and Searchable Channel Performance table.
  - **Realtime Activity Panel:** Auto-refresh toggle (20s polling) + manual refresh showing Realtime Active Users (30m), Last 5 Minutes Active Users & Page Views, per-minute bar chart (`minutesAgo`), Leading Countries, and Currently Viewed Pages (`unifiedScreenName`).
  - Supports Light & Dark semantic CSS tokens and responsive layouts (`xl` down to `390px` mobile), with synchronous `useRef` action locking against duplicate submissions.
- **Navigation & Route Protection**
  - Added lazy loadable `WebsiteAnalyticsPage` to `frontend/src/workspace-routes.ts`.
  - Mounted `/website-analytics` behind `RequireUnifiedPermission` (`analytics.google`) in `frontend/src/App.tsx`.
  - Added `"Website Analytics"` under Insights in `frontend/src/components/layout/UnifiedShell.tsx` gated on `PERMISSION_KEYS.ANALYTICS_GOOGLE`.

---

## 2. API Endpoints Implemented

All endpoints validate DTOs strictly (`forbidNonWhitelisted`) and enforce RBAC + organization/location boundaries.

### Business Workspace Endpoints (`/api/v1/ga4/*`, `OrganizationMemberGuard` + `x-organization-id`)
| Method | Path | Permission Required | Purpose |
| :--- | :--- | :--- | :--- |
| `GET` | `/ga4/status` | `analytics.google` | Connection status, `analytics.readonly` scope state, mapped GA4 properties |
| `GET` | `/ga4/connect` | `analytics.google` + `locations.manage_connections` | Generate incremental OAuth authorization URL |
| `GET` | `/ga4/connections/:connectionId/authorize` | `analytics.google` + `locations.manage_connections` | Re-authorize specific Google connection for GA4 scope |
| `GET` | `/ga4/discover` | `analytics.google` + `locations.manage_connections` | Discover GA4 properties via Admin API `accountSummaries` |
| `GET` | `/ga4/properties` | `analytics.google` | List authorized mapped GA4 properties (respects `SELECTED_LOCATIONS`) |
| `POST` | `/ga4/properties` | `analytics.google` + `locations.manage_connections` | Map a GA4 property to business or location |
| `PATCH` | `/ga4/properties/:propertyMappingId` | `analytics.google` + `locations.manage_connections` | Update property location link, default flag, or active status |
| `DELETE` | `/ga4/properties/:propertyMappingId` | `analytics.google` + `locations.manage_connections` | Unmap GA4 property and invalidate cache |
| `GET` | `/ga4/report` | `analytics.google` | Historical KPIs, trend, devices, channels, geo, demographics |
| `GET` | `/ga4/realtime` | `analytics.google` | Realtime active users, last 5 minutes, top countries, viewed pages |

### Platform Admin Endpoints (`/api/v1/platform/ga4/:organizationId/*`, `PlatformAdminAuthGuard`)
Mirrors the exact routes above under `/api/v1/platform/ga4/:organizationId/...`, enforcing `PermissionsService.assertPlatformAccess` across organization-scoped `PlatformManagerOrganization` assignments.

---

## 3. Official Google Analytics Documentation Verification

Verified against official Google Analytics v1beta documentation (`developers.google.com/analytics`):
- **Admin API (`analyticsadmin.googleapis.com/v1beta`):** `accountSummaries`, `properties/{propertyId}`.
- **Historical Data API (`:runReport`):**
  - Metrics: `totalUsers`, `newUsers`, `activeUsers`, `sessions`, `engagementRate` (`0..1`), `userEngagementDuration`, `averageSessionDuration`, `totalRevenue`, `screenPageViews`.
  - Dimensions: `date`, `newVsReturning`, `deviceCategory`, `country`, `city`, `userAgeBracket`, `sessionDefaultChannelGroup`.
- **Realtime Data API (`:runRealtimeReport`, `minuteRanges: [{ startMinutesAgo: 29, endMinutesAgo: 0 }]`):**
  - Metrics: `activeUsers`, `screenPageViews`.
  - Dimensions: `minutesAgo` (`00`–`29`, summed `00`–`04` for Last 5 Minutes), `country`, `unifiedScreenName`, `deviceCategory`.

---

## 4. Schema & Additive Migration Changes

- **Schema (`server/prisma/schema.prisma`):**
  - Added `GoogleAnalyticsProperty` model with unique `(organizationId, propertyId)`, optional `locationId` (nullable FK with `ON DELETE SET NULL`), `googleConnectionId` FK (`ON DELETE CASCADE`), metadata fields (`propertyResource`, `displayName`, `accountResource`, `accountDisplayName`, `timeZone`, `currencyCode`, `industryCategory`, `propertyType`), `isDefault`, `isActive`, `lastSyncedAt`, and `lastError`.
  - Added back-relations on `Organization`, `Location`, and `GoogleConnection`.
- **Migration:** `server/prisma/migrations/20261218162000_phase3b_ga4_analytics/migration.sql` (strictly additive `CREATE TABLE`, indexes, and FKs; `npx prisma validate` and `npx prisma generate` succeeded).

---

## 5. Files Modified / Created

- **Database / Prisma:** `server/prisma/schema.prisma`, `server/prisma/migrations/20261218162000_phase3b_ga4_analytics/migration.sql`
- **Backend:**
  - `server/src/google/google-oauth.service.ts`
  - `server/src/ga4/dto/ga4.dto.ts`
  - `server/src/ga4/ga4.types.ts`
  - `server/src/ga4/ga4-api-client.service.ts`
  - `server/src/ga4/ga4.service.ts`
  - `server/src/ga4/ga4.controller.ts`
  - `server/src/ga4/ga4.module.ts`
  - `server/src/ga4/ga4.spec.ts`
  - `server/src/app.module.ts`
- **Frontend:**
  - `frontend/src/types/ga4.ts`
  - `frontend/src/api/ga4.api.ts`
  - `frontend/src/pages/ga4/WebsiteAnalyticsPage.tsx`
  - `frontend/src/workspace-routes.ts`
  - `frontend/src/App.tsx`
  - `frontend/src/components/layout/UnifiedShell.tsx`
- **Deliverable:** `PHASE3B_REPORT.md`

---

## 6. Verification Results

| Check | Outcome | Details |
| :--- | :--- | :--- |
| Prisma schema & client | **PASS** | `npx prisma validate && npx prisma generate` exited 0 |
| Backend Lint (`oxlint`) | **PASS** | `npm --prefix server run lint` exited 0 (0 warnings/errors in GA4 files) |
| Backend Build (`nest build`) | **PASS** | `npm --prefix server run build` exited 0 |
| Backend Unit & Security Suite | **PASS** | `cd server && npx vitest run src/`: **34/34 files passed (230/230 tests passed)**, including `src/ga4/ga4.spec.ts` (**9/9 passed** covering incremental OAuth scope preservation, `403 GA4_SCOPE_MISSING` without breaking GBP, `429` retry + `401`/`403` handling, `ANALYTICS_GOOGLE` & `LOCATIONS_MANAGE_CONNECTIONS` RBAC, `SELECTED_LOCATIONS` isolation, cross-tenant scoping, Redis caching & in-flight deduplication, thresholded demographics handling, realtime 5m parsing, custom date limits, and `ValidationPipe` DTO rejection) |
| Full `npm --prefix server test` | **35/37 PASS** | `test/remaining-demo.spec.ts` and `test/studio-persistence.spec.ts` failed due to sandbox TCP block (`connect EPERM 127.0.0.1:55449`); all 35 non-DB unit/E2E suites passed (232/234 tests) |
| Frontend Lint & TypeScript/Vite Build | **PASS** | `npm --prefix frontend run lint && npm --prefix frontend run build` exited 0 |
| Frontend Automated Unit Tests | **PASS** | `node --test frontend/tests/*.test.ts`: **11/11 passed** |
| Git Diff Formatting | **PASS** | `git diff --check -- ':!server/src/generated/prisma'` exited 0 |
| Targeted Browser QA | **PASS** | Verified rendered `frontend/dist` (`127.0.0.1:4199`) against mock API (`127.0.0.1:5001`): login -> `/dashboard` -> sidebar `"Website Analytics"` link -> `/website-analytics`; all 8 KPIs, traffic/revenue charts, Realtime 30m/5m/countries/pages, devices, Countries/Cities tabs, thresholded Demographics alert, Channel Search filter, 7D/30D/90D/Custom ranges, Discover & Map property modal, missing-scope CTA (`Beta Clinic`), revoked-permission sidebar hiding + `Module Access Restricted` (`Gamma Restricted Studio`), Dark theme & mobile `390x844` layout, with **0 console errors and 0 uncaught page errors**. |

---

## 7. Required Google Cloud & Deployment Configuration

Before enabling live customer GA4 reporting outside local mocked environments:
1. **Enable Google Cloud APIs** in the GCP project owning `GOOGLE_CLIENT_ID`:
   - **Google Analytics Admin API** (`analyticsadmin.googleapis.com`)
   - **Google Analytics Data API** (`analyticsdata.googleapis.com`)
2. **OAuth Consent Screen Scopes:**
   - Add `https://www.googleapis.com/auth/analytics.readonly` to the OAuth consent screen's configured scopes (alongside existing `https://www.googleapis.com/auth/business.manage`) and ensure test users or Google OAuth verification covers `analytics.readonly`.
3. **Database Migration:**
   - Apply `20261218162000_phase3b_ga4_analytics` (`npx prisma migrate deploy` with valid `DIRECT_URL`) in staging/production when approved.
4. **GA4 Property Prerequisites for Demographics:**
   - Ensure target GA4 properties have **Google Signals** enabled and meet Google's minimum privacy threshold; otherwise Website Analytics explicitly surfaces Google's thresholding notice.
