# Meridian GBP — AmplisPulse Feature Parity Audit

**Audit Date:** 2026-12-18  
**Branch / HEAD:** `feature/module-7-automation` @ `4dd4aa4` (`fix: resolve GBP sync lock conflicts and scope-aware job deduplication`)  
**Scope:** Read-only architecture, schema, backend, frontend, OAuth/API, test, security, and billing audit comparing existing Meridian GBP capabilities against the **12 AmplisPulse Feature Overview modules**.

---

## 1. Repository State & Verification Baseline

- **Git Working Tree:**
  - `server/`: Clean (0 uncommitted changes).
  - `frontend/`: 52 modified tracked files and 12 untracked files (Phase 1 performance optimizations & Phase 2 design-system changes preserved untouched). `frontend/src/.env` is present on disk and gitignored.
- **Database Schema:** [server/prisma/schema.prisma](file:///Users/ashishkumar/Desktop/B2B/server/prisma/schema.prisma) (1,519 lines, 18 migrations under `server/prisma/migrations/`).
- **Non-Destructive Test Baseline (Observed):**
  - `frontend`: `npm run build` (`tsc -b && vite build`, 201ms), `npm run lint` (`eslint .`, 0 errors/warnings), `node --test tests/*.test.ts` (**11/11 passed**: `ai-polling.test.ts`, `query-cache.test.ts`).
  - `server`: `npm run lint` (`oxlint --type-aware src/ test/`, 0 errors, 10 warnings across 293 files), `npm run build` (`nest build` exit 0).
  - `server` Vitest (`npm test`): **32/34 files passed (213/215 tests)**. All 31 unit specs under `server/src/**/*.spec.ts` + `server/test/manual-post.spec.ts` passed; `server/test/remaining-demo.spec.ts` and `server/test/studio-persistence.spec.ts` failed with `connect EPERM 127.0.0.1:55449` because the isolated local PostgreSQL test instance is unreachable inside the sandbox. `*.e2e-spec.ts` and `*.integration.ts` suites require live DB/Redis and were not executed in this offline audit.

### Classification Legend
- **COMPLETE AND VERIFIED:** Implemented end-to-end (frontend + backend + DB + API/mocks) and verified by passing automated tests in this codebase without functional/security gaps.
- **IMPLEMENTED BUT NOT VERIFIED:** Implemented end-to-end (UI + API + DB + unit tests/logic), but lacks full isolated PostgreSQL/Redis integration or browser E2E verification or exhibits minor non-blocking gaps.
- **PARTIALLY IMPLEMENTED:** Core code exists on frontend/backend, but required sub-capabilities, DTO validation, security enforcement, or API wiring are incomplete.
- **UI ONLY:** Visual shell/controls exist without real backend persistence or provider integration.
- **NOT IMPLEMENTED:** Absent across schema, backend, and frontend (or only placeholder permission keys exist).
- **BLOCKED BY EXTERNAL API:** Integration code exists and is unit-tested against mocks, but live verification/execution requires external Google OAuth consent, live Google Business Profile/GA4/GSC API quotas, or third-party provider credentials unavailable offline.

---

## 2. Executive Summary Matrix

| # | AmplisPulse Module | Overall Status | Summary of Findings |
| :--- | :--- | :--- | :--- |
| 1 | Platform Dashboard | `PARTIALLY IMPLEMENTED` | Rich portfolio KPIs, search, business/Google status filters, date presets, and location cards exist; **Location Group** filter/grouping is missing; live GBP sync is externally blocked. |
| 2 | Business Location Management | `PARTIALLY IMPLEMENTED` | Profile details, period performance comparisons, and Calls/Directions/Website/Bookings metrics exist; **Profile Strength score** & per-location GBP verification API polling are missing. |
| 3 | Google Account & Integration Management | `PARTIALLY IMPLEMENTED` | Multi-account GBP OAuth & AES-256-GCM encryption are built; **Search Console**, **GA4**, and **Instagram** property mappings are **NOT IMPLEMENTED**. |
| 4 | Team Management & Access Control | `PARTIALLY IMPLEMENTED` | User directory, granular RBAC catalog (including placeholder keys for phase-next modules), and org/location assignments exist; **P0/P1 gaps** in `mustChangePassword` enforcement, `UserPermissionGrant` overrides in `TenantAccessPolicyService`, raw `@Body()` DTO bypasses, and `400` vs `403` in `PostsService`. |
| 5 | Review Management | `PARTIALLY IMPLEMENTED` | Stats, sentiment, star distribution, approval queue, Auto-Pilot consent gates, and async AI drafting work; **`PlatformAiReviewController` bypasses AI quota, `draftVersion` optimistic lock, DTO validation, and deleted-review checks**; live GBP sync/reply blocked offline. |
| 6 | Posts & Publishing | `PARTIALLY IMPLEMENTED` | Monthly calendar, Update/Offer/Event types, 1500-char counter, live preview, AI rewrite/regeneration, drafts, and scheduling work; **video attachment is NOT IMPLEMENTED**, validation DTOs & unsaved-changes warnings missing, live publishing externally blocked. |
| 7 | Media Library | `PARTIALLY IMPLEMENTED` | Drag-and-drop upload, file picker, preview modal, GBP publish mapping, and aggregate stats work; **camera capture, video upload, and per-category media counts are NOT IMPLEMENTED**, and upload categories lack exact `Profile` / `At Work` labels. |
| 8 | Website Analytics (GA4) | `NOT IMPLEMENTED` | Zero GA4 OAuth scope, Data API v1beta client, Realtime API, Prisma models, or UI views (device, geo, age, channel, sessions, engagement, revenue, realtime active users/pages). |
| 9 | Google Search Console | `NOT IMPLEMENTED` | Permission keys (`search_console.*`) exist flagged `implemented: false`; zero OAuth scope, Webmasters/Search Analytics API client, models, or Queries/Pages/Countries/Devices/Dates views. |
| 10 | Reports & Business Performance | `PARTIALLY IMPLEMENTED` | GBP impressions/discovery/device performance charts & ad-hoc CSV/PDF export exist; **Report dashboard, scheduled reports (one-time/weekly/monthly), CRUD/copy actions, and GBP Search Term Breakdown are NOT IMPLEMENTED**. |
| 11 | Local Search Ranking | `NOT IMPLEMENTED` | Permission keys (`ranking.*`) exist flagged `implemented: false`; zero project/keyword models, SERP provider integration, scheduler, or UI. Compliant provider (DataForSEO / BrightLocal / SerpApi) identified below. |
| 12 | Settings | `PARTIALLY IMPLEMENTED` | Org & per-location automation/auto-reply settings & safety gates work; self-service password change/reset routes return `403`, `mustChangePassword` guard is inert, dark-theme tokens incomplete. |

---

## 3. Requirement-by-Requirement Parity Audit

### Module 1: Platform Dashboard
- **Frontend Route & Component:** `/dashboard` → `UnifiedDashboardSwitch` ([App.tsx](file:///Users/ashishkumar/Desktop/B2B/frontend/src/App.tsx#L164)), [PlatformDashboardPage.tsx](file:///Users/ashishkumar/Desktop/B2B/frontend/src/pages/platform/PlatformDashboardPage.tsx), [DashboardPage.tsx](file:///Users/ashishkumar/Desktop/B2B/frontend/src/pages/tenant/DashboardPage.tsx)
- **Backend Controller & Service:** [PlatformAdminController](file:///Users/ashishkumar/Desktop/B2B/server/src/platform-admin/platform-admin.controller.ts), [PlatformAdminService](file:///Users/ashishkumar/Desktop/B2B/server/src/platform-admin/platform-admin.service.ts), [AnalyticsService](file:///Users/ashishkumar/Desktop/B2B/server/src/analytics/analytics.module.ts), [GoogleController](file:///Users/ashishkumar/Desktop/B2B/server/src/google/google.controller.ts)
- **Database Models:** `Organization`, `Location`, `GoogleConnection`, `GoogleAccount`, `Review`, `LocationPerformance`, `SyncJob`

| Feature | Classification | Evidence | Missing / Gaps / Blockers |
| :--- | :--- | :--- | :--- |
| Multi-location overview | `IMPLEMENTED BUT NOT VERIFIED` | Aggregated portfolio KPIs & historical trends in `PlatformDashboardPage.tsx` | Full DB-backed integration test (`phase1a-command-center.e2e-spec.ts`) not executed in sandbox. |
| Location search & filters | `IMPLEMENTED BUT NOT VERIFIED` | `filterBusinessId`, `filterLocationId`, `filterLocationSearch` (250ms debounce) | Needs browser E2E verification across viewports. |
| Status, group, & reporting-period filters | `PARTIALLY IMPLEMENTED` | Business status, Google connection status, and `7d`/`30d`/`90d`/`custom` date filters work | **Location Group filter (`LocationGroup` model & UI selector) is NOT IMPLEMENTED.** |
| Location performance cards | `IMPLEMENTED BUT NOT VERIFIED` | Grid/List location portfolio cards showing verification badge, avg rating, reviews, pending replies, connection & sync status (`PlatformDashboardPage.tsx#L1824-L1900`) | Cards do not show per-location Calls/Directions/Website/Bookings inline without drilling in; unverified in headless browser against Postgres. |
| Google synchronization | `BLOCKED BY EXTERNAL API` | `GoogleController` + `GbpSyncService` + `GbpSyncProcessor` (BullMQ) | Unit-tested (`multi-account-gbp.spec.ts`); live Google OAuth & GBP API calls blocked in offline sandbox and require live Google quota/consent. |

---

### Module 2: Business Location Management
- **Frontend Route & Component:** `/locations` (`UnifiedLocationsSwitch` → [LocationsPage.tsx](file:///Users/ashishkumar/Desktop/B2B/frontend/src/pages/tenant/LocationsPage.tsx)), `/businesses/:businessId` ([PlatformBusinessDetailPage.tsx](file:///Users/ashishkumar/Desktop/B2B/frontend/src/pages/platform/PlatformBusinessDetailPage.tsx))
- **Backend Controller & Service:** [GoogleController](file:///Users/ashishkumar/Desktop/B2B/server/src/google/google.controller.ts), [GbpSyncService](file:///Users/ashishkumar/Desktop/B2B/server/src/google/gbp-sync.service.ts), [GbpApiClientService](file:///Users/ashishkumar/Desktop/B2B/server/src/google/gbp-api-client.service.ts), [AnalyticsService](file:///Users/ashishkumar/Desktop/B2B/server/src/analytics/analytics.module.ts)
- **Database Models:** `Location`, `LocationPerformance`, `GoogleAccount`, `Review`
- **External API & OAuth Scopes:** Google My Business Account Management v1, Business Information v1, Business Profile Performance v1; scope `https://www.googleapis.com/auth/business.manage`

| Feature | Classification | Evidence | Missing / Gaps / Blockers |
| :--- | :--- | :--- | :--- |
| Business profile overview | `IMPLEMENTED BUT NOT VERIFIED` | Syncs address, phone, additionalPhones, websiteUri, hours, categories, attributes, openInfo, coordinates | `LocationsPage.tsx` still contains 33 hardcoded light-mode color classes breaking dark theme. |
| Profile verification status | `PARTIALLY IMPLEMENTED` | Stored on `GoogleAccount.verificationState` (`gbp-sync.service.ts#L277`) and shown on Dashboard cards | Per-location Google Verifications API (`locations.getGoogleUpdated` / `VoiceOfMerchantState`) is not fetched or stored per `Location`. |
| Profile strength information | `NOT IMPLEMENTED` | None | No weighted completeness/strength score calculation (photos, categories, hours, description, attributes, website, verification) in backend or UI. |
| Calls, direction requests, website clicks, bookings | `PARTIALLY IMPLEMENTED` | `LocationPerformance` ingests `CALL_CLICKS`, `WEBSITE_CLICKS`, `BUSINESS_DIRECTION_REQUESTS`, `BUSINESS_BOOKINGS`, `BUSINESS_CONVERSATIONS`; rendered in Dashboard & Advanced Analytics | `LocationsPage.tsx` lacks a dedicated per-location performance metrics card/chart tab; live data requires GBP Performance API sync. |
| Period-based performance comparisons | `IMPLEMENTED BUT NOT VERIFIED` | `AnalyticsService` & `PlatformAdminService` compute current vs prior window deltas (`DeltaPill`); verified in `analytics.service.spec.ts` | Live DB E2E unverified in sandbox. |
| Location-level controls | `IMPLEMENTED BUT NOT VERIFIED` | Sync profile, sync reviews, purge/retention audit, automation overrides | Needs E2E verification under `SELECTED_LOCATIONS` + `UserPermissionGrant` overrides. |

---

### Module 3: Google Account & Integration Management
- **Frontend Route & Component:** `/google-accounts` → [GoogleAccountsPage.tsx](file:///Users/ashishkumar/Desktop/B2B/frontend/src/pages/platform/GoogleAccountsPage.tsx), `/auth/google/callback` ([GoogleAuthCallbackPage.tsx](file:///Users/ashishkumar/Desktop/B2B/frontend/src/pages/auth/GoogleAuthCallbackPage.tsx))
- **Backend Controller & Service:** [GoogleController](file:///Users/ashishkumar/Desktop/B2B/server/src/google/google.controller.ts), [GoogleOAuthService](file:///Users/ashishkumar/Desktop/B2B/server/src/google/google-oauth.service.ts), [TokenEncryptionService](file:///Users/ashishkumar/Desktop/B2B/server/src/google/token-encryption.service.ts)
- **Database Models:** `GoogleConnection`, `GoogleAccount`, `AgencyClient`
- **Existing Tests:** `multi-account-gbp.spec.ts`, `token-encryption.phase1b.spec.ts`, `google.service.spec.ts`

| Feature | Classification | Evidence | Missing / Gaps / Blockers |
| :--- | :--- | :--- | :--- |
| Multiple Google accounts | `IMPLEMENTED BUT NOT VERIFIED` | Supports multiple `GoogleConnection` & `GoogleAccount` records per org (`max` quota enforced via `UsageService`), encrypted tokens (`AES-256-GCM`), reconnect & expiry recovery | Live multi-account OAuth handshake requires browser + Google OAuth consent. |
| Google Business Profile connections & status | `BLOCKED BY EXTERNAL API` | Status enum `ACTIVE` / `REAUTH_REQUIRED` / `DISCONNECTED`; `POST /sync`, `/reconnect`, `delete` routes | Revoked refresh-token transitions tested via mocks; live Google callback blocked offline. |
| Google Search Console property mapping | `NOT IMPLEMENTED` | None | Missing `GoogleSearchConsoleProperty` model, `webmasters.readonly` OAuth scope, site-list API (`webmasters/v3/sites`), and mapping UI. |
| Google Analytics GA4 property mapping | `NOT IMPLEMENTED` | None | Missing `GoogleAnalyticsProperty` model, `analytics.readonly` OAuth scope, GA4 Admin API (`analyticsadmin.googleapis.com`) property selector, and mapping UI. |
| Instagram account mapping | `NOT IMPLEMENTED` | None | Missing Meta Graph API OAuth flow, token encryption, `InstagramAccount` model, and UI. (Blocked externally without Meta App credentials & Business Verification). |

---

### Module 4: Team Management & Access Control
- **Frontend Route & Component:** `/users` → [PlatformUserManagementPage.tsx](file:///Users/ashishkumar/Desktop/B2B/frontend/src/pages/platform/PlatformUserManagementPage.tsx) (legacy `/team` redirects to `/users`; `TeamPage.tsx` unmounted)
- **Backend Controller & Service:** [PlatformUsersController](file:///Users/ashishkumar/Desktop/B2B/server/src/platform-admin/platform-users.controller.ts), [PlatformUsersService](file:///Users/ashishkumar/Desktop/B2B/server/src/platform-admin/platform-users.service.ts), [PermissionsService](file:///Users/ashishkumar/Desktop/B2B/server/src/permissions/permissions.service.ts), [TenantAccessPolicyService](file:///Users/ashishkumar/Desktop/B2B/server/src/agency/tenant-access-policy.service.ts)
- **Database Models:** `User`, `PlatformAdmin`, `OrganizationMembership`, `LocationAssignment`, `UserPermissionGrant`, `PlatformManagerBusinessAssignment`, `PlatformPermissionGrant`, `PermissionChangeLog`
- **Existing Tests:** `platform-admin-provisioning.spec.ts`, `permission-combinations.phase1b.spec.ts`, `permissions.service.spec.ts`, `tenant-isolation.guards.spec.ts`, `platform-auth-cache-security.spec.ts`, `tenant-access-policy.phase1b.spec.ts`

| Feature | Classification | Evidence | Missing / Gaps / Blockers |
| :--- | :--- | :--- | :--- |
| User directory & create/manage users (email/password) | `PARTIALLY IMPLEMENTED` | `GET/POST/PATCH /platform-admin/users`, email+temp-password provisioning, status toggles, audit trail & `sessionVersion` revocation | **Security/UX Bugs:** `createManagedUser` sets `mustChangePassword: false`; `JwtAuthGuard` & `PlatformAdminAuthGuard` hardcode `mustChangePassword: false`; `@AllowPasswordChange()` has no enforcing guard; self-service password change/reset endpoints return `403` and frontend `/force-change-password` + `/forgot-password` redirect away. |
| Business & location-specific assignments | `IMPLEMENTED BUT NOT VERIFIED` | `PlatformManagerBusinessAssignment` (for `PLATFORM_MANAGER`), `OrganizationMembership` (`ALL_LOCATIONS` vs `SELECTED_LOCATIONS`) + `LocationAssignment` | DB-backed `phase3-user-access.e2e-spec.ts` & `phase5-authorization.e2e-spec.ts` unverified in sandbox. |
| Granular module permissions (Posts, Media, Reviews, Reports, Search Console, Analytics, Ranking) | `PARTIALLY IMPLEMENTED` | All 7 module key groups defined in [permissions.constants.ts](file:///Users/ashishkumar/Desktop/B2B/server/src/common/constants/permissions.constants.ts) & UI matrix | `search_console`, `ranking`, and `reports` are flagged `implemented: false` in catalog because backing endpoints do not exist yet. |
| Backend enforcement of all permissions | `PARTIALLY IMPLEMENTED` | `PermissionsGuard`, `OrganizationMemberGuard`, `PlatformAdminAuthGuard` | **P1 Vulnerabilities:** (1) `TenantAccessPolicyService.assertLocationPermission` skips `UserPermissionGrant` overrides for `OWNER`/`ADMIN` `ALL_LOCATIONS` and relies on stale `LocationAssignment` booleans for `SELECTED_LOCATIONS` (`tenant-access-policy.service.ts#L223-L310`), and `canSyncClient` skips `UserPermissionGrant` checks (`#L418-L435`); (2) `PostsService.access` throws `400 BadRequestException` instead of `403` (`posts.service.ts#L105-L112`); (3) Raw `@Body()` handlers in `media.controller.ts`, `posts.module.ts`, `google.controller.ts`, `ai-review.controller.ts`, `notification-center.controller.ts`, `analytics.module.ts` bypass global `ValidationPipe`. |

---

### Module 5: Review Management
- **Frontend Route & Component:** `/reviews` → [ReviewsPage.tsx](file:///Users/ashishkumar/Desktop/B2B/frontend/src/pages/tenant/ReviewsPage.tsx), `/ai-assistant` → [PlatformAiAssistantPage.tsx](file:///Users/ashishkumar/Desktop/B2B/frontend/src/pages/platform/PlatformAiAssistantPage.tsx) / [AiAssistantPage.tsx](file:///Users/ashishkumar/Desktop/B2B/frontend/src/pages/tenant/AiAssistantPage.tsx), `/approval-queue` → [ApprovalQueuePage.tsx](file:///Users/ashishkumar/Desktop/B2B/frontend/src/pages/automation/ApprovalQueuePage.tsx), `/publishing-history` → [PublishingHistoryPage.tsx](file:///Users/ashishkumar/Desktop/B2B/frontend/src/pages/automation/PublishingHistoryPage.tsx)
- **Backend Controller & Service:** `AiReviewController`, `PlatformAiReviewController` ([ai-review.controller.ts](file:///Users/ashishkumar/Desktop/B2B/server/src/ai/ai-review.controller.ts)), [AiReviewService](file:///Users/ashishkumar/Desktop/B2B/server/src/ai/ai-review.service.ts), [GeminiService](file:///Users/ashishkumar/Desktop/B2B/server/src/ai/gemini.service.ts), [ReviewProcessingService](file:///Users/ashishkumar/Desktop/B2B/server/src/automation/review-processing.service.ts), [ApprovalQueueService](file:///Users/ashishkumar/Desktop/B2B/server/src/automation/approval-queue.service.ts), [ReplyPublishingService](file:///Users/ashishkumar/Desktop/B2B/server/src/automation/reply-publishing.service.ts)
- **Database Models:** `Review`, `ReviewAudit`, `ReplyPublishAttempt`, `OutboxEvent`, `Location`, `Organization`
- **External API & OAuth Scopes:** Gemini API (`GEMINI_API_KEY`); Google GBP v4 Reviews (`business.manage`)
- **Existing Tests:** `ai.service.spec.ts`, `review-processing.service.spec.ts`, `approval-queue.service.spec.ts`, `reply-publishing.service.spec.ts`, `gbp-reconciliation.spec.ts`

| Feature | Classification | Evidence | Missing / Gaps / Blockers |
| :--- | :--- | :--- | :--- |
| Review statistics, pending/manual counts, sentiment, star rating distribution, latest reviews | `IMPLEMENTED BUT NOT VERIFIED` | Aggregated in `AnalyticsService`, `PlatformAdminService`, `ApprovalQueueService`; displayed with charts/filters in `ReviewsPage` & `AdvancedAnalyticsPage` | Missing Redis `invalidateAnalyticsCache` calls in `ReviewProcessingService`, `AiReplyProcessor`, and `ApprovalQueueService` causes brief stale read caches until TTL expiry. |
| Review synchronization | `BLOCKED BY EXTERNAL API` | `GbpSyncService.syncLocationReviews` with pagination-loop checks, deletion/reply reconciliation, and Outbox ingestion | Unit-tested against mocks (`gbp-reconciliation.spec.ts`); live sync blocked offline. |
| AI reply generation | `PARTIALLY IMPLEMENTED` | Tenant async pipeline (`AiReviewService` + `AiReplyProcessor`) enforces `UsageService` AI quota, PII redaction, language/tone match, and safety validation | **P1 Gap:** `PlatformAiReviewController` (`platform/google/:orgId/reviews/:reviewId/generate-draft` & `save-draft`) bypasses `UsageService` quota (`AI_RESPONSES_GENERATED`), fails to increment `draftVersion`, uses untyped `@Body()`, and `saveDraft` omits `remoteDeletedAt` guard; `ReviewsPage` lacks unsaved-draft navigation guard; requires live `GEMINI_API_KEY` externally. |
| Location-level automatic review replies & approval/safety workflows | `IMPLEMENTED BUT NOT VERIFIED` | Effective policy cascade (`DISABLED` / `MANUAL` / `APPROVAL_QUEUE` / `AUTO_PILOT`), mandatory `autoPublishEligible` consent, 1–3 star / negative / high-risk escalation, Emergency Stop, env+DB publishing gate, optimistic locking | Comprehensive unit specs pass; end-to-end BullMQ + Postgres + browser verification pending in isolated runtime. |

---

### Module 6: Posts & Publishing
- **Frontend Route & Component:** `/posts` → `UnifiedPostsSwitch` → [PostsStudio.tsx](file:///Users/ashishkumar/Desktop/B2B/frontend/src/pages/platform/PostsStudio.tsx)
- **Backend Controller & Service:** [posts.module.ts](file:///Users/ashishkumar/Desktop/B2B/server/src/posts/posts.module.ts), [PostsService](file:///Users/ashishkumar/Desktop/B2B/server/src/posts/posts.service.ts), `gbp-posts-media.util.ts`
- **Database Models:** `BusinessPost`, `BusinessBrandProfile`, `PostAutoSettings`, `MediaAsset`
- **External API & OAuth Scopes:** Google GBP v4 `localPosts` (`business.manage`); Gemini API for post text
- **Existing Tests:** `gbp-posts-media.spec.ts`

| Feature | Classification | Evidence | Missing / Gaps / Blockers |
| :--- | :--- | :--- | :--- |
| Monthly post calendar | `IMPLEMENTED BUT NOT VERIFIED` | `calendarDays` grid & date selection in `PostsStudio.tsx` | Needs responsive/dark-theme browser QA. |
| Update, Offer, and Event post types | `IMPLEMENTED BUT NOT VERIFIED` | `UPDATE` (mapped to `STANDARD`), `OFFER` (coupon/terms/redemptionUrl), `EVENT` (title/start/end) validated & mapped in `gbp-posts-media.util.ts` | Raw `@Body() d: Data` bypasses `ValidationPipe` (`posts.module.ts`). |
| Description editor with character counter | `IMPLEMENTED BUT NOT VERIFIED` | `<textarea maxLength={1500}>` with `{len}/1500` counter + backend length check (`1–1500`) | Missing `beforeunload` / unsaved-changes guard on editor navigation. |
| Image and video attachment | `PARTIALLY IMPLEMENTED` | Drag-and-drop & gallery selection for images (`PNG`, `JPEG`, `WebP` ≤ 5MB) work | **Video attachment is NOT IMPLEMENTED** (`<input accept="image/...">`, `validateStudioImageBuffer` rejects video containers). |
| Media gallery integration | `IMPLEMENTED BUT NOT VERIFIED` | Picker shows uploaded `MediaAsset` items + imported Google `BusinessMedia` URLs | Relies on persistent storage config for external URLs when publishing to Google. |
| Live preview | `IMPLEMENTED BUT NOT VERIFIED` | Right-hand `<aside className="studio-preview">` displays live GBP post preview (`PostsStudio.tsx#L2117-L2143`) | None functionally beyond editor polish. |
| AI-assisted post description regeneration | `PARTIALLY IMPLEMENTED` | Buttons (`Generate caption`, `Rewrite content`, `Shorten content`, `Change tone`, `Generate alternatives`, `Suggest CTA`) backed by `POST /ai/text` | Uses untyped `@Body()`; requires `GEMINI_API_KEY` externally. |
| Draft creation, editing, & scheduled publishing | `PARTIALLY IMPLEMENTED` | Draft CRUD, Submit/Approve/Reject, scheduled worker (`PostScheduler`), live Google publish with read-back verification | `PostsService.access` returns `400` instead of `403`; live publishing gated behind env+DB toggle & external GBP API. |

---

### Module 7: Media Library
- **Frontend Route & Component:** `/media` → `UnifiedPostsSwitch media` → [MediaStudio.tsx](file:///Users/ashishkumar/Desktop/B2B/frontend/src/pages/platform/MediaStudio.tsx)
- **Backend Controller & Service:** [media.controller.ts](file:///Users/ashishkumar/Desktop/B2B/server/src/posts/media.controller.ts), [PostsService](file:///Users/ashishkumar/Desktop/B2B/server/src/posts/posts.service.ts)
- **Database Models:** `MediaAsset`, `BusinessMedia`
- **External API & OAuth Scopes:** Google GBP v4 `media` (`business.manage`), configured object storage (local/S3/Cloudinary via `MediaStorageService`)
- **Existing Tests:** `gbp-posts-media.spec.ts`

| Feature | Classification | Evidence | Missing / Gaps / Blockers |
| :--- | :--- | :--- | :--- |
| Categories (`Work`, `Exterior`, `Interior`, `Teams`, `Additional`, `Cover`, `Profile`, `Logo`) | `PARTIALLY IMPLEMENTED` | Backend publish map supports `COVER`, `PROFILE`, `LOGO`, `EXTERIOR`, `INTERIOR`, `AT_WORK`, `TEAMS`, `ADDITIONAL`; Google category dropdown on publish/preview card includes all GBP categories | Upload `mediaCategories` (`Logo`, `Cover Photo`, `Exterior`, `Interior`, `Products`, `Services`, `Team`, `Food and Drink`, `Promotional Graphics`, `Festival Banners`, `AI Generated`, `Other`) does not expose explicit `Profile` or `Work`/`At Work` upload labels cleanly; also accepts video-less images only. |
| Drag-and-drop upload & file selection | `IMPLEMENTED BUT NOT VERIFIED` | Dropzone + concurrent upload queue (`MAX_CONCURRENT_UPLOADS = 2`), auto-compression >5MB, SHA-256 deduplication | Video uploads not supported; raw `@Body()` parameters bypass `ValidationPipe` (`media.controller.ts`). |
| Camera capture | `NOT IMPLEMENTED` | None | No `<input capture="environment">` mobile camera trigger or desktop `navigator.mediaDevices.getUserMedia` capture modal. |
| Category-wise media counts | `NOT IMPLEMENTED` | `stats` only computes `{ total, uploaded, ai, google, bytes }` (`media.controller.ts#L198-L204`) | Missing server aggregation & UI pills showing count per category (`Cover`, `Interior`, `Exterior`, `Work`, `Teams`, etc.). |
| Media preview & management | `IMPLEMENTED BUT NOT VERIFIED` | Prev/Next preview modal, metadata rename/recategorize, download, batch delete with protections for Google-published/post-attached assets, approve/publish workflow | Preview modal lacks focus trap/restoration. |

---

### Module 8: Website Analytics (Google Analytics GA4)
- **Frontend Route & Component:** **None** (`/analytics` currently renders GBP + Review + Post + AI analytics in [AdvancedAnalyticsPage.tsx](file:///Users/ashishkumar/Desktop/B2B/frontend/src/pages/tenant/AdvancedAnalyticsPage.tsx))
- **Backend Controller & Service:** **None** (`AnalyticsService` in `analytics.module.ts` queries internal PostgreSQL tables `Review`, `LocationPerformance`, `BusinessPost`, `MediaAsset`, `UsageRecord` only)
- **Database Models:** **None**
- **Required External API & OAuth Scopes:** Google Analytics Data API v1 (`analyticsdata.googleapis.com` — `properties.runReport`, `properties.runRealtimeReport`) + Google Analytics Admin API v1beta (`analyticsadmin.googleapis.com`); OAuth scope `https://www.googleapis.com/auth/analytics.readonly`

| Feature | Classification | Evidence | Missing / Gaps / Blockers |
| :--- | :--- | :--- | :--- |
| GA4 integration & property mapping | `NOT IMPLEMENTED` | Permission key `analytics.google` exists in catalog | Currently guards GBP `LocationPerformance`; zero GA4 OAuth scope, property model, API client, or backend controller. |
| Device-wise audience distribution | `NOT IMPLEMENTED` | None | Missing GA4 report dimension `deviceCategory`. |
| Country & city analytics | `NOT IMPLEMENTED` | None | Missing GA4 report dimensions `country`, `city`. |
| Age-group analytics (where available) | `NOT IMPLEMENTED` | None | Missing GA4 `userAgeBracket` dimension + threshold handling (Google signals privacy thresholding). |
| Channel performance & channel search | `NOT IMPLEMENTED` | None | Missing `sessionDefaultChannelGroup` report + filter/search UI. |
| Sessions, engagement rate, avg engagement time, revenue | `NOT IMPLEMENTED` | None | Missing GA4 metrics `sessions`, `engagementRate`, `userEngagementDuration`/`averageSessionDuration`, `totalRevenue`. |
| Total, new, & returning users | `NOT IMPLEMENTED` | None | Missing `totalUsers`, `newUsers`, `newVsReturning` dimension. |
| Realtime active users, last 5 minutes, leading country, currently viewed pages | `NOT IMPLEMENTED` | None | Missing GA4 `runRealtimeReport` (`activeUsers`, `minutesAgo`, `country`, `unifiedScreenName`). Blocked externally once built until user connects GA4 OAuth & GA4 property quota. |

---

### Module 9: Google Search Console
- **Frontend Route & Component:** **None**
- **Backend Controller & Service:** **None**
- **Database Models:** **None** (Permission keys `SEARCH_CONSOLE_VIEW` / `SEARCH_CONSOLE_MANAGE` exist flagged `implemented: false` at [permissions.constants.ts#L300-L312](file:///Users/ashishkumar/Desktop/B2B/server/src/common/constants/permissions.constants.ts#L300-L312))
- **Required External API & OAuth Scopes:** Google Search Console API v3 (`searchconsole.googleapis.com` — `sites.list`, `searchanalytics.query`); OAuth scope `https://www.googleapis.com/auth/webmasters.readonly`

| Feature | Classification | Evidence | Missing / Gaps / Blockers |
| :--- | :--- | :--- | :--- |
| Total clicks, impressions, average CTR, average position | `NOT IMPLEMENTED` | Permission keys only | Missing GSC property mapping, OAuth scope, sync/query service, caching, and UI KPI cards. |
| Interactive performance charts | `NOT IMPLEMENTED` | None | Missing dual-axis Recharts line/area charts for clicks/impressions/CTR/position. |
| Search query analysis | `NOT IMPLEMENTED` | None | Missing query dimension table, search/sort filters, pagination. |
| Queries, Pages, Countries, Devices, & Dates views | `NOT IMPLEMENTED` | None | Missing tabbed breakdown across `query`, `page`, `country`, `device`, and `date` dimensions. |
| Date range & daily granularity controls | `NOT IMPLEMENTED` | None | Missing date preset/custom range picker + GSC ~2-3 day data-freshness notice (`dataState`). Blocked externally until user connects verified GSC site OAuth. |

---

### Module 10: Reports & Business Performance
- **Frontend Route & Component:** `/analytics` ([AdvancedAnalyticsPage.tsx](file:///Users/ashishkumar/Desktop/B2B/frontend/src/pages/tenant/AdvancedAnalyticsPage.tsx) handles GBP performance & ad-hoc export); **no `/reports` route or Reports Dashboard component**
- **Backend Controller & Service:** [AnalyticsService](file:///Users/ashishkumar/Desktop/B2B/server/src/analytics/analytics.module.ts) (`@Get()` analytics + `@Get('export')` CSV/PDF dump)
- **Database Models:** `LocationPerformance` (Permission keys `REPORTS_VIEW`, `REPORTS_GENERATE`, `REPORTS_EXPORT` exist flagged `implemented: false` at [permissions.constants.ts#L329-L339](file:///Users/ashishkumar/Desktop/B2B/server/src/common/constants/permissions.constants.ts#L329-L339))

| Feature | Classification | Evidence | Missing / Gaps / Blockers |
| :--- | :--- | :--- | :--- |
| Report management dashboard & generation | `NOT IMPLEMENTED` | Only ad-hoc `analytics/export` CSV/PDF snapshot exists | Missing `ReportTemplate` / `ReportRun` Prisma models, `/reports` controller & UI dashboard, multi-module report builder. |
| Report type, category, project, & location filters | `NOT IMPLEMENTED` | None | Missing report filter & categorization model/UI. |
| One-time, weekly, & monthly report scheduling (+ last/next update info) | `NOT IMPLEMENTED` | None | Missing BullMQ recurring scheduler, `lastRunAt`/`nextRunAt` tracking, email delivery worker. |
| Download, edit, copy, & delete actions | `PARTIALLY IMPLEMENTED` | Ad-hoc CSV & PDF download works in `AnalyticsControllerBase.export` | Missing persisted report definitions to edit, copy, clone, or delete, and stored downloadable generated files. |
| GBP performance reports & trend charts | `IMPLEMENTED BUT NOT VERIFIED` | Multi-series Search vs Maps & click action trend charts in `AdvancedAnalyticsPage.tsx` & `PlatformDashboardPage.tsx` | Live sync requires connected GBP API. |
| Google Search & Maps discovery insights + Mobile & desktop breakdown | `IMPLEMENTED BUT NOT VERIFIED` | `BUSINESS_IMPRESSIONS_{DESKTOP,MOBILE}_{SEARCH,MAPS}` stored in `LocationPerformance` & aggregated in `AnalyticsService` | Live sync requires connected GBP Performance API. |
| Search term breakdown | `NOT IMPLEMENTED` | None | `GbpApiClientService` does not call GBP Performance `locations.searchkeywords.impressions.monthly.list`; no `LocationSearchKeyword` DB model or UI table exists. |

---

### Module 11: Local Search Ranking
- **Frontend Route & Component:** **None**
- **Backend Controller & Service:** **None**
- **Database Models:** **None** (Permission keys `RANKING_VIEW`, `RANKING_MANAGE_KEYWORDS`, `RANKING_EXPORT` exist flagged `implemented: false` at [permissions.constants.ts#L314-L327](file:///Users/ashishkumar/Desktop/B2B/server/src/common/constants/permissions.constants.ts#L314-L327))

| Feature | Classification | Evidence | Missing / Gaps / Blockers |
| :--- | :--- | :--- | :--- |
| Ranking project creation (business type, project name, domain, keywords, Google region, device type, search location) | `NOT IMPLEMENTED` | Permission keys only | Missing `RankingProject`, `RankingKeyword`, `RankingSnapshot` Prisma models, CRUD controller/service, BullMQ check scheduler, and `/ranking` UI. |
| Compliant Automated Measurement Data Provider | **Provider Architecture Recommended** | N/A | **External Blocker:** Direct Google Search / Google Maps HTML scraping violates Google ToS and fails behind CAPTCHAs/anti-bot gates. Use a compliant commercial SERP/Local Rank API such as **DataForSEO (Google Maps & Organic SERP API)**, **BrightLocal API**, or **SerpApi (Google Maps / Local Results Engine)** behind server-side rate-limited queues and explicit env API keys, with deterministic mock/adapter isolation when keys are absent. |

---

### Module 12: Settings
- **Frontend Route & Component:** `/settings` ([SettingsPage.tsx](file:///Users/ashishkumar/Desktop/B2B/frontend/src/pages/tenant/SettingsPage.tsx)), `/automation` ([AutomationSettingsPage.tsx](file:///Users/ashishkumar/Desktop/B2B/frontend/src/pages/automation/AutomationSettingsPage.tsx)), `/settings/notifications` (`NotificationSettingsPage` in `NotificationCenterPage.tsx`)
- **Backend Controller & Service:** [AutomationController](file:///Users/ashishkumar/Desktop/B2B/server/src/automation/automation.controller.ts), [AutomationSettingsService](file:///Users/ashishkumar/Desktop/B2B/server/src/automation/automation-settings.service.ts), [UsersController](file:///Users/ashishkumar/Desktop/B2B/server/src/users/users.controller.ts)

| Feature | Classification | Evidence | Missing / Gaps / Blockers |
| :--- | :--- | :--- | :--- |
| Individual location-level automatic review reply controls | `IMPLEMENTED BUT NOT VERIFIED` | `PATCH /automation/locations/:locationId/settings` & `/auto-pilot-consent`, rating range, tone, language-match, custom prompt, audit log (`AutomationPolicyHistory`) | Needs dark-theme migration in `AutomationSettingsPage.tsx` (25 hardcoded color occurrences) + unsaved-changes guard + E2E QA. |
| Business settings, access controls, & automation safety preservation | `PARTIALLY IMPLEMENTED` | Org automation settings, emergency stop, live publishing gates, email verification request | Self-service password change/reset routes return `403`, `mustChangePassword` is unenforced by JWT guards, and `SettingsPage.tsx` contains 9 hardcoded light-theme classes. |

---

## 4. Razorpay Billing Status (Preserved & Audited Separately)

Existing Razorpay Test Mode scaffolding must be preserved while completing the remaining lifecycle:

- **Completed:** Test-mode key enforcement (`rzp_test_*`) in [RazorpayClientService](file:///Users/ashishkumar/Desktop/B2B/server/src/billing/razorpay-client.service.ts), `POST /billing/checkout-order` with `PaymentTransaction` + `PaymentAttempt`, `POST /billing/verify-payment` HMAC-SHA256 & Razorpay order verification, `POST /billing/webhooks/razorpay` raw-body HMAC verification & `(provider, razorpayEventId)` deduplication, and `UsageService` backend quota metering; unit & mocked HTTP E2E specs (`billing.service.spec.ts`, `razorpay-billing.e2e-spec.ts`).
- **Remaining Work:**
  1. `BillingService.verifyPayment` does **not** create/activate/renew/upgrade `Subscription` ([billing.service.ts#L810-L886](file:///Users/ashishkumar/Desktop/B2B/server/src/billing/billing.service.ts#L810-L886)).
  2. `ingestRazorpayWebhook` persists `WebhookProcessingStatus.RECEIVED` into `PaymentWebhookEvent`, with **no processor/worker** settling events (`payment.captured`, `payment.failed`, refunds) ([billing.service.ts#L967-L999](file:///Users/ashishkumar/Desktop/B2B/server/src/billing/billing.service.ts#L967-L999)).
  3. `CreatePlanDto` & `SubscriptionsService.createPlan` omit `amountPaise` & `currency` ([subscriptions.dto.ts#L40-L86](file:///Users/ashishkumar/Desktop/B2B/server/src/subscriptions/dto/subscriptions.dto.ts#L40-L86)), creating ₹0 plans blocked at checkout.
  4. Missing renewal/expiry/grace-period (`ACTIVE` → `PAST_DUE` → `EXPIRED`) cron, upgrade/downgrade transition, cancellation flow, and invoice summary/download endpoints.
  5. [billing.api.ts](file:///Users/ashishkumar/Desktop/B2B/frontend/src/api/billing.api.ts) lacks checkout/verify/cancel/invoice methods; `/subscription` redirects to `/dashboard` ([App.tsx#L340](file:///Users/ashishkumar/Desktop/B2B/frontend/src/App.tsx#L340)); [SubscriptionPage.tsx](file:///Users/ashishkumar/Desktop/B2B/frontend/src/pages/tenant/SubscriptionPage.tsx), [PlatformPlansPage.tsx](file:///Users/ashishkumar/Desktop/B2B/frontend/src/pages/platform/PlatformPlansPage.tsx), and [PlatformSubscriptionsPage.tsx](file:///Users/ashishkumar/Desktop/B2B/frontend/src/pages/platform/PlatformSubscriptionsPage.tsx) are unmounted.

---

## 5. Cross-Cutting Blockers, Security Findings & Frontend Reliability

1. **ObserveModule Placeholder Fallback (P0):** [app.module.ts#L52-L56](file:///Users/ashishkumar/Desktop/B2B/server/src/app.module.ts#L52-L56) falls back to `'YOUR_APP_KEY'` / `'YOUR_APP_SECRET'`.
2. **`mustChangePassword` Inert Guard (P0):** Hardcoded `false` in [jwt-auth.guard.ts#L110-L117](file:///Users/ashishkumar/Desktop/B2B/server/src/common/guards/jwt-auth.guard.ts#L110-L117) and [platform-admin-auth.guard.ts#L88-L95](file:///Users/ashishkumar/Desktop/B2B/server/src/common/guards/platform-admin-auth.guard.ts#L88-L95).
3. **`UserPermissionGrant` Bypass in `TenantAccessPolicyService` (P1):** Skipped in `assertLocationPermission` (`OWNER`/`ADMIN` + `SELECTED_LOCATIONS`) and `canSyncClient` ([tenant-access-policy.service.ts#L223-L435](file:///Users/ashishkumar/Desktop/B2B/server/src/agency/tenant-access-policy.service.ts#L223-L435)).
4. **DTO Validation Bypass (P1):** Raw `@Body()` handlers in `media.controller.ts`, `posts.module.ts`, `google.controller.ts`, `ai-review.controller.ts`, `notification-center.controller.ts`, and `analytics.module.ts` bypass global `ValidationPipe`.
5. **Quota / Locking Bypass in `PlatformAiReviewController` (P1):** Skips `UsageService`, `draftVersion` increment, and `remoteDeletedAt` check ([ai-review.controller.ts#L254-L351](file:///Users/ashishkumar/Desktop/B2B/server/src/ai/ai-review.controller.ts#L254-L351)).
6. **HTTP `400` on Authz Failure (P1):** `PostsService.access` returns `BadRequestException` instead of `ForbiddenException` ([posts.service.ts#L105-L112](file:///Users/ashishkumar/Desktop/B2B/server/src/posts/posts.service.ts#L105-L112)).
7. **Missing Background Cache Invalidation (P1):** `ReviewProcessingService`, `AiReplyProcessor`, and `ApprovalQueueService` omit `invalidateAnalyticsCache`.
8. **Frontend Dark-Theme & Accessibility Gaps (P2):** 45 frontend files contain hardcoded light-only classes; `Modal.tsx` and `Drawer.tsx` lack focus trapping/restoration; `PostsStudio`, `AutomationSettingsPage`, `SettingsPage`, `ReviewsPage` lack unsaved-changes warnings; root `package.json` duplicates frontend deps.

---

## 6. Dependency-Aware Implementation Roadmap

### Phase 3A: Existing Feature Gaps & Security Verification
- Remove `'YOUR_APP_KEY'` / `'YOUR_APP_SECRET'` fallback in `app.module.ts`.
- Fix `mustChangePassword` enforcement across JWT guards, provisioning, and password-change endpoints/routes.
- Enforce `UserPermissionGrant` overrides consistently in `TenantAccessPolicyService`.
- Convert `PostsService.access` authz failures to `403 ForbiddenException`.
- Add strict `class-validator` DTOs across all untyped `@Body()` endpoints.
- Fix `PlatformAiReviewController` quota enforcement, `draftVersion` optimistic locking, and `remoteDeletedAt` guard; add `invalidateAnalyticsCache` to AI/Approval workers.
- Complete Razorpay plan pricing (`amountPaise`/`currency`), `verifyPayment` & webhook subscription settlement, expiry/cancel/invoice flows, and frontend `/subscription` + `/platform/plans` + `/platform/subscriptions` wiring (tracked alongside Phase 3A/parallel billing milestone).

### Phase 3B: Google Analytics (GA4) Integration
- **Schema:** Add `GoogleAnalyticsProperty` model linked to `GoogleConnection` & `Organization`/`Location`.
- **OAuth:** Extend incremental/module Google OAuth flow to request `https://www.googleapis.com/auth/analytics.readonly` scope cleanly without breaking existing `business.manage` tokens.
- **Backend:** Add `GoogleAnalyticsModule` (`Ga4ClientService`, `Ga4Service`, `Ga4Controller`) exposing property discovery (`analyticsadmin`), historical `runReport` (device, country, city, age group with threshold-safe handling, channel performance & search, sessions, engagement rate, avg engagement time, revenue, total/new/returning users), and `runRealtimeReport` (active users, last 5 minutes, leading country, currently viewed pages) with Redis TTL caching & RBAC (`analytics.google`).
- **Frontend:** Add GA4 property mapping UI under `/google-accounts` + GA4 Website Analytics workspace tab/route (`/website-analytics` or inside `/analytics`), with mocked API fixtures when OAuth/property is disconnected.

### Phase 3C: Google Search Console Integration
- **Schema:** Add `SearchConsoleProperty` model linked to `GoogleConnection` & `Organization`/`Location`.
- **OAuth:** Add incremental scope `https://www.googleapis.com/auth/webmasters.readonly`.
- **Backend:** Add `SearchConsoleModule` querying `sites.list` & `searchanalytics.query` for totals (clicks, impressions, CTR, position), daily trends, and paginated/searchable dimensions (`query`, `page`, `country`, `device`, `date`) enforced by `SEARCH_CONSOLE_VIEW` / `SEARCH_CONSOLE_MANAGE` (`implemented: true` in catalog).
- **Frontend:** Add GSC property selector + `/search-console` workspace view with interactive Recharts trends, date range & granularity controls, and 5 dimension tabs (Queries, Pages, Countries, Devices, Dates).

### Phase 3D: Reports & Scheduled Reporting
- **Schema:** Add `ReportDefinition` (type, category, project/business, location filters, schedule cadence `ONCE`/`WEEKLY`/`MONTHLY`, `lastRunAt`, `nextRunAt`, recipients/config) and `ReportRun` (status, storage key, CSV/PDF output metadata) + `LocationSearchKeyword` for GBP search terms.
- **GBP Search Term Breakdown:** Extend `GbpApiClientService` & `GbpSyncService` to fetch `locations.searchkeywords.impressions.monthly.list` during performance syncs and display search-term tables cleanly.
- **Backend:** Build `ReportsModule` + BullMQ `REPORTS` processor with CRUD, clone/copy, manual run, recurring schedule dispatcher, CSV/PDF export & download, enforced by `REPORTS_VIEW` / `REPORTS_GENERATE` / `REPORTS_EXPORT` (`implemented: true`).
- **Frontend:** Mount `/reports` dashboard with filter bar, schedule modal, last/next run columns, and download/edit/copy/delete actions.

### Phase 3E: Local Search Ranking Project Management
- **Provider Adapter Architecture:** Implement `RankingProviderPort` backed by a ToS-compliant external SERP/Local Rank API adapter (recommended: **DataForSEO Google Maps / Local Finder API**, with **BrightLocal** or **SerpApi** swappable) + strict mock adapter when API keys are unconfigured. Zero direct Google scraping.
- **Schema:** Add `RankingProject` (name, businessType, websiteDomain, googleRegion, deviceType, searchLocation, lat/lng) and `RankingKeyword` + `RankingCheckResult`.
- **Backend & Queue:** Add `RankingModule` + scheduled rank-check processor + CSV export enforced by `RANKING_VIEW` / `RANKING_MANAGE_KEYWORDS` / `RANKING_EXPORT` (`implemented: true`).
- **Frontend:** Mount `/ranking` workspace with project creation wizard, keyword manager, regional/device filters, and rank history charts.

### Phase 3F: Posts, Media & Remaining Feature Parity
- **Dashboard & Locations:** Add `LocationGroup` model & Dashboard group filter; add per-location GBP Verification polling + weighted **Profile Strength** score card & per-location performance KPI breakdown on `LocationsPage` / `PlatformBusinessDetailPage`.
- **Posts & Media:** Add **video attachment & upload support** (`video/mp4`, `video/quicktime` validated magic bytes & size limits within storage/Google specs), **camera capture** UI in `MediaStudio`, explicit **category-wise media counts** in `media.controller.ts` + category pills (ensuring `Work`/`At Work`, `Exterior`, `Interior`, `Teams`, `Additional`, `Cover`, `Profile`, `Logo` parity), and unsaved-changes warnings across editors.
- **Integrations:** Add Instagram account mapping data model + Meta Graph OAuth scaffolding under `/google-accounts` (or Integrations tab), explicitly gated/documented against Meta App credentials.

### Phase 3G: Complete Integration Testing & Production Readiness
- Migrate remaining 45 hardcoded light-mode frontend files to semantic theme CSS variables; add focus trapping & restoration to `Modal.tsx` and `Drawer.tsx`; prune duplicate root deps and unused legacy pages.
- Run full unit, isolated PostgreSQL & Redis integration/e2e suites (`phase1a`, `phase3`, `phase5`, `razorpay-billing`, `module7-*`, `module8-*`, `module9-*`, `module11-*`, plus new GA4/GSC/Reports/Ranking/Billing specs).
- Run headless Playwright QA across **Desktop (`1440×900`)**, **Tablet (`768×1024`)**, **Mobile (`390×844`)**, and **Small Mobile (`320×568`)** in **Light** and **Dark** themes with zero console/network errors and Phase 1/2 bundle/cache performance checks preserved.

---

## 7. Stage Acceptance Criteria

- **Phase 3A:** Zero placeholder env secrets; 100% `@Body()` routes validated via DTOs; `403` returned across all unauthorized tenant/location/`UserPermissionGrant`/post operations; `mustChangePassword` enforced; background workers invalidate read cache; Razorpay Test Mode checkout + webhook settlement + plan pricing + cancel/expiry/invoices verified end-to-end with mocked SDK & isolated Postgres.
- **Phase 3B:** Users can map a GA4 property (incremental `analytics.readonly` OAuth), inspect historical audience/geo/age/channel/revenue metrics and 5-minute realtime active users/pages, strictly scoped by org/location & `analytics.google`.
- **Phase 3C:** Users can map a Search Console site (`webmasters.readonly`), view clicks/impressions/CTR/position charts & daily granularity, and slice Queries/Pages/Countries/Devices/Dates views under `search_console.*` permissions.
- **Phase 3D:** `/reports` supports creating, editing, copying, deleting, running, and scheduling (once/weekly/monthly) multi-category reports with accurate `lastRunAt`/`nextRunAt` tracking and CSV/PDF download, plus GBP Search Term Breakdown synced via GBP Performance API.
- **Phase 3E:** `/ranking` supports creating ranking projects (business type, domain, keywords, region, device, location) and executing automated checks cleanly via the compliant external provider adapter (or isolated mock without scraping).
- **Phase 3F:** Dashboard supports location groups; Locations show profile strength & verification state; Posts & Media support video uploads, mobile/webcam camera capture, category-wise counts, all 8 GBP categories, and Instagram account mapping.
- **Phase 3G:** Dark & light themes render cleanly across all pages and all 4 target viewports; focus traps pass keyboard QA; all unit, isolated Postgres/Redis integration, and browser E2E checks pass with zero regressions against Phase 1/Phase 2 metrics.
