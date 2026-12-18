# Meridian GBP — Phase 3D Implementation Report (Reports & Scheduled Reporting)

**Module:** Module 10 — Reports & Scheduled Reporting  
**Status:** LOCALLY ACCEPTED (Backend + Frontend builds, lints, automated unit/security/BullMQ tests, and targeted Browser QA all pass; live PostgreSQL integration tests require non-sandboxed DB connectivity).  
**Scope Compliance:** Phase 3D only. Existing GBP, GA4, Search Console, AI workflows, and billing remain intact. Ranking & Instagram remain disabled (`implemented: false`).

---

## 1. Implemented Features

### Permissions (`server/src/common/constants/permissions.constants.ts`)
- Enabled the `reports` module (`implemented: true`) for `REPORTS_VIEW` (`reports.view`), `REPORTS_GENERATE` (`reports.generate`), and `REPORTS_EXPORT` (`reports.export`), preserving `ranking` (`implemented: false`) and existing role hierarchy + explicit override support.

### GBP Official Monthly Search Keywords (`server/src/google/`)
- Extended [gbp-api-client.service.ts](file:///Users/ashishkumar/Desktop/B2B/server/src/google/gbp-api-client.service.ts) with `fetchMonthlySearchKeywords` calling official Google Business Profile Performance API (`GET https://businessprofileperformance.googleapis.com/v1/{parent=locations/*}/searchkeywords/impressions/monthly`) with pagination (`pageSize=100`, `pageToken`) and threshold metadata (`insightsValue.value` vs `insightsValue.threshold`).
- Extended [gbp-sync.service.ts](file:///Users/ashishkumar/Desktop/B2B/server/src/google/gbp-sync.service.ts) (`syncLocationPerformance`) to persist trailing 3-month search terms into `LocationSearchKeyword` cleanly alongside daily performance metrics (`BUSINESS_IMPRESSIONS_{DESKTOP,MOBILE}_{SEARCH,MAPS}`, `WEBSITE_CLICKS`, `CALL_CLICKS`, `BUSINESS_DIRECTION_REQUESTS`, `BUSINESS_BOOKINGS`).

### Reports Backend, Scheduling & BullMQ Worker (`server/src/reports/`)
- **CRUD & Lifecycle ([reports.service.ts](file:///Users/ashishkumar/Desktop/B2B/server/src/reports/reports.service.ts), [reports.controller.ts](file:///Users/ashishkumar/Desktop/B2B/server/src/reports/reports.controller.ts)):**
  - Report creation, listing with filters (`reportType`, `category`, `locationId`, `status`, `scheduleFrequency`, `search`), detail/preview with run history, editing, safe duplication (resets copy schedule to `NONE`), deletion, manual generation/retry, and search keyword table queries across both Business Workspace (`/api/v1/reports/*`) and Platform Admin (`/api/v1/platform/reports/:organizationId/*`).
- **Report Types Supported:** `GBP_PERFORMANCE`, `REVIEWS`, `WEBSITE_ANALYTICS`, `SEARCH_CONSOLE`, `COMBINED_BUSINESS`.
- **Scheduling & Timezones ([reports-schedule.util.ts](file:///Users/ashishkumar/Desktop/B2B/server/src/reports/reports-schedule.util.ts)):**
  - Supports `NONE`, `ONCE`, `WEEKLY`, and `MONTHLY` cadences with validated IANA timezones (`UTC`, `America/New_York`, etc.) and `nextRunAt` tracking.
- **BullMQ Background Processing & Safety ([reports.processor.ts](file:///Users/ashishkumar/Desktop/B2B/server/src/reports/reports.processor.ts)):**
  - Dedicated queue `REPORTS_GENERATION` (`reports-generation`) in [queue.constants.ts](file:///Users/ashishkumar/Desktop/B2B/server/src/queue/queue.constants.ts).
  - Redis NX scheduler leader lock (`reports:scheduler:leader-lock`) and per-definition duplicate job prevention (active `QUEUED`/`RUNNING` check + Redis NX enqueue lock returning `409 REPORT_RUN_IN_PROGRESS`).
  - **Pre-execution Permission Recheck:** Before executing any queued or scheduled run, `executeReportRun` re-verifies organization `ACTIVE` status, creator `ACTIVE` user/admin status, current `REPORTS_VIEW` + `REPORTS_GENERATE` grants, and `SELECTED_LOCATIONS` access; if revoked, the run fails safely and disables future scheduled runs.
  - Honest partial reporting: records `status: PARTIAL`, `isPartial: true`, `partialSources`, and `availabilityNotes` whenever GA4 or Search Console is unconnected or missing metrics without fabricating numbers.
- **Downloadable Exports ([reports-export.util.ts](file:///Users/ashishkumar/Desktop/B2B/server/src/reports/reports-export.util.ts)):**
  - Reuses multi-page `%PDF-1.4` generator (`reportPdf`) and produces formula-injection-sanitized RFC-4180 CSV exports protected by `REPORTS_EXPORT` and location isolation.

### Reports Frontend (`frontend/src/pages/reports/ReportsPage.tsx`)
- Summary KPI cards, multi-filter bar (`search`, `reportType`, `category`, `locationId`, `scheduleFrequency`, `status`), report table with `Last Updated`, `Next Run`, and `Run`/`Retry`, `PDF`, `CSV`, `Edit`, `Duplicate`, `Delete` actions.
- Interactive **Report Preview** with auto-polling during `QUEUED`/`RUNNING`, partial-integration notices, GBP Search vs Maps discovery cards, Desktop vs Mobile breakdown chart, Actions summary (`websiteClicks`, `callClicks`, `directionRequests`, `bookings`), Reviews summary, GA4 & Search Console cards, and a dedicated **GBP Search Terms** breakdown tab (`LocationSearchKeyword`).
- **Create / Edit Report Modal** with report type, category, location scope, date preset/custom dates, and one-time/weekly/monthly schedule + timezone controls.
- Integrated into [UnifiedShell.tsx](file:///Users/ashishkumar/Desktop/B2B/frontend/src/components/layout/UnifiedShell.tsx), [App.tsx](file:///Users/ashishkumar/Desktop/B2B/frontend/src/App.tsx), and [workspace-routes.ts](file:///Users/ashishkumar/Desktop/B2B/frontend/src/workspace-routes.ts) gated by `PERMISSION_KEYS.REPORTS_VIEW`.

---

## 2. API Endpoints Implemented

Exposed for both Tenant (`/api/v1/reports/*`, `OrganizationMemberGuard` + `x-organization-id`) and Platform Admin (`/api/v1/platform/reports/:organizationId/*`, `PlatformAdminAuthGuard`):

| Method | Endpoint | Permission Required | Purpose |
| :--- | :--- | :--- | :--- |
| `GET` | `/` | `reports.view` | Summary stats & filtered report definitions |
| `GET` | `/keywords` | `reports.view` | GBP monthly search keyword breakdown across permitted locations |
| `POST` | `/` | `reports.view` + `reports.generate` | Create report definition & optionally enqueue initial generation |
| `GET` | `/:reportId` | `reports.view` | Definition detail, latest snapshot payload & run history |
| `PATCH` | `/:reportId` | `reports.view` + `reports.generate` | Edit report config, date range & schedule |
| `POST` | `/:reportId/duplicate` | `reports.view` + `reports.generate` | Clone report config as an unscheduled copy |
| `DELETE` | `/:reportId` | `reports.view` + `reports.generate` | Delete report definition & cascaded runs |
| `POST` | `/:reportId/generate` | `reports.view` + `reports.generate` | Enqueue BullMQ report run (duplicate-job protected) |
| `GET` | `/:reportId/export?format=pdf\|csv` | `reports.view` + `reports.export` | Stream downloadable PDF or CSV snapshot |

---

## 3. Schema & Migration Changes

- **Models Added (`server/prisma/schema.prisma`):**
  - Enums: `ReportType`, `ReportScheduleFrequency`, `ReportRunStatus`
  - Tables: `ReportDefinition`, `ReportRun`, `LocationSearchKeyword`
- **Additive Migration:** `server/prisma/migrations/20261218173000_phase3d_reports/migration.sql` (validated with `npx prisma validate && npx prisma generate`).

---

## 4. Verification Results

| Check | Outcome | Details |
| :--- | :--- | :--- |
| Prisma schema & client | **PASS** | `npx prisma validate && npx prisma generate` exited 0 |
| Reports spec (`src/reports/reports.spec.ts`) | **PASS** | **7/7 passed** (timezone/schedule math, GBP `searchkeywords.impressions.monthly.list` pagination & threshold flags, CRUD + partial report generation, duplicate job `409` rejection, creator permission recheck aborting scheduled execution on revocation, cross-tenant + `REPORTS_EXPORT` isolation, CSV formula neutralization & `%PDF-1.4` export, `forbidNonWhitelisted` DTO validation) |
| Full backend `src/` unit suite | **PASS** | `cd server && npx vitest run src/`: **36/36 files passed (245/245 tests passed)** |
| Backend lint & build | **PASS** | `npm --prefix server run lint` (`oxlint --type-aware`) & `npm --prefix server run build` (`nest build`) exited 0 |
| Frontend lint, TS check & build | **PASS** | `npm --prefix frontend run lint && npm --prefix frontend run build` exited 0 |
| Frontend automated unit tests | **PASS** | `node --test frontend/tests/*.test.ts`: **11/11 passed** |
| Diff hygiene | **PASS** | `git diff --check -- ':!server/src/generated/prisma'` exited 0 |
| Targeted Browser QA (`/reports`) | **PASS** | Verified `frontend/dist` (`127.0.0.1:4199`) against mock API (`127.0.0.1:5001`): login -> `/dashboard` -> `"Reports"` sidebar link -> `/reports`; 4 summary cards, partial-report notice, GBP Discovery/Device/Action KPIs & charts, Reviews & GA4 summaries, PDF & CSV exports (HTTP 200), Create / Duplicate / Edit / Run / Delete workflows, GBP Search Terms tab + filtering (`Thresholded` badge), revoked-permission hiding + `Module Access Restricted` (`Beta Restricted Clinic`), Dark mode & `390x844` mobile layout with **0 console errors and 0 uncaught page errors**. |

---

## 5. Remaining Blockers / Operational Notes

1. **PostgreSQL & Redis Integration Environment:** Live BullMQ worker queue execution, migration deployment (`20261218173000_phase3d_reports`), and live GBP Search Keywords API sync require non-sandboxed PostgreSQL, Redis, and GCP OAuth credentials.
