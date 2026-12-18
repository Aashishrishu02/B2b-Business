# Meridian GBP — Phase 3A.1 Security & Parity Hardening Report

**Acceptance Status:** `LOCALLY ACCEPTED`

Phase 3A.1 security fixes, regression unit specs, strict DTO validation, TypeScript builds, lints, whitespace checks, and targeted browser QA for authentication, forced password change, inline wrong-password error handling, business switching, permissions UI, and unauthorized navigation all passed locally against in-memory/mock adapters. Full acceptance remains `LOCALLY ACCEPTED` (rather than `FULLY ACCEPTED`) because outbound socket connections (`connect EPERM 127.0.0.1:55449`, `127.0.0.1:5432`, `127.0.0.1:6379`) are blocked inside the command sandbox, preventing live PostgreSQL and BullMQ/Redis integration E2E execution, and `/locations` hit a mock-fixture shape mismatch on `/google/retention-audit` during browser QA.

---

## 1. Initial and Final Git Status

- **Repository Branch:** `feature/module-7-automation`
- **Base Commit (`HEAD`):** `4dd4aa42e54826a84eafc671df3b0ae71cf9f0c5`
- **Preservation Guarantee:** All 52 existing `frontend/` modified files and 13 untracked files from Phase 1/2 modernization and `FEATURE_PARITY_AUDIT.md` were preserved without reset, stash, or discard. No commits or pushes were made.

### Initial State (Pre-Phase 3A.1)
- Staged: `0`
- Modified: `52` files under `frontend/`
- Untracked: `13` files (`FEATURE_PARITY_AUDIT.md`, `frontend/PHASE1_REPORT.md`, `frontend/PHASE2_REPORT.md`, `frontend/src/contexts/ThemeProvider.tsx`, `theme-context.ts`, `useBusinessLocations.ts`, `useDebouncedSearch.ts`, `useGoogleWorkspace.ts`, `AutomationTrendChart.tsx`, `RatingChart.tsx`, `workspace-routes.ts`, `phase1-navigation.mjs`, `query-cache.test.ts`)

### Final State (End of Phase 3A.1)
- Staged: `0`
- Modified: `78` tracked files (`frontend/` Phase 1/2 files + Phase 3A.1 frontend/backend security fixes + updated `phase3`/`phase5` E2E specs and `tenant-isolation.guards.spec.ts`)
- Untracked Additions (`+5` beyond initial 13):
  - `server/src/analytics/dto/analytics.dto.ts`
  - `server/src/common/phase3a1-security.spec.ts`
  - `server/src/notifications/dto/notifications.dto.ts`
  - `server/src/posts/dto/studio.dto.ts`
  - `PHASE3A1_REPORT.md`

---

## 2. Security Findings Addressed, Root Causes & Implementation Details

### 2.1 Telemetry Configuration (`ObserveModule`)
- **Finding:** `server/src/app.module.ts` previously supplied hardcoded `'YOUR_APP_KEY'` / `'YOUR_APP_SECRET'` fallback literals to `ObserveModule.forRoot(...)`.
- **Fix:** Added exported `isValidObserveTelemetryConfig(appKey, appSecret)` in `server/src/app.module.ts` rejecting empty strings and placeholder literals; conditionally register `ObserveModule.forRoot(...)` only when valid credentials exist so optional telemetry neither leaks credentials nor breaks startup.

### 2.2 Authentication & Forced Password-Change Lifecycle
- **Root Causes:**
  - `JwtAuthGuard` (`server/src/common/guards/jwt-auth.guard.ts`) and `PlatformAdminAuthGuard` (`server/src/common/guards/platform-admin-auth.guard.ts`) hardcoded `mustChangePassword: false` and ignored `@AllowPasswordChange()`.
  - `PlatformUsersService` created temporary-password accounts and admin password resets with `mustChangePassword: false`, while `UsersController` and `PlatformAdminController` disabled authenticated `/change-password`.
  - Frontend `AuthProvider`, `PlatformAuthProvider`, `RouteGuards`, `ForceChangePasswordPage`, `TeamLoginPage`, and `SettingsPage` either lacked `/force-change-password` enforcement or triggered unnecessary `/organizations` calls on restricted sessions.
  - Frontend `client.ts` 401 response interceptor treated HTTP `401` `"Current password is incorrect"` from `/users/me/change-password` as an expired JWT, causing an unintended logout to `/team-login` instead of displaying inline validation feedback.
- **Implementation:**
  - Enforced `Boolean(user.mustChangePassword)` and `Boolean(admin.mustChangePassword)` in `JwtAuthGuard` / `PlatformAdminAuthGuard`, throwing `403 PASSWORD_CHANGE_REQUIRED` on any route not marked `@AllowPasswordChange()`.
  - Re-enabled `POST /api/v1/users/me/change-password` (`UsersService.changePassword`) and `POST /api/v1/platform/me/change-password` (`PlatformAdminService.changeOwnPassword`), verifying current password, enforcing complexity (`@MinLength(10)` + upper/lower/digit regex in `ChangePasswordDto` & `PlatformChangePasswordDto`), hashing with Argon2id, clearing `mustChangePassword`, bumping `sessionVersion`, revoking active refresh sessions, and calling `invalidateAnalyticsCache`.
  - Updated `PlatformUsersService.createManagedUser` and `updateManagedUser` to set `mustChangePassword: true` for temporary-password provisioning and admin resets while leaving unflagged existing accounts untouched.
  - Public password recovery routes (`/auth/password-reset/request` and `/confirm`) remain disabled (`403 ForbiddenException`).
  - Updated frontend `RouteGuards`, `App.tsx`, `AuthProvider`, `PlatformAuthProvider`, `TeamLoginPage`, `ForceChangePasswordPage`, `SettingsPage`, and `client.ts` (skipping refresh/logout on `/change-password` current-password 401s).

### 2.3 RBAC, Tenant Isolation & Future-Module Gating
- **Root Causes:**
  - `TenantAccessPolicyService.assertLocationPermission` skipped `UserPermissionGrant` overrides on `ALL_LOCATIONS` owners/admins and skipped intersecting `LocationAssignment` flags on `BUSINESS` workspaces; `canSyncClient` could bypass explicit revocations.
  - Permission catalog allowed unimplemented module keys (`ga4.*`, `search_console.*`, `reports.*`, `ranking.*`, `instagram.*`) to propagate through broad presets/grants.
  - `PostsService.access` threw `BadRequestException` (`400`) on authorization denials instead of `403`/`401`.
- **Implementation:**
  - Excluded `UNIMPLEMENTED_PERMISSION_KEYS` (preserving `FUTURE_PLANNED_MODULES = ['ga4', 'search_console', 'reports', 'ranking', 'instagram']`) from business and non-`SUPER_ADMIN` platform scopes in `permissions.constants.ts` and `permissions.service.ts`; kept `AUTOMATION_EMERGENCY_STOP` restricted to `SUPER_ADMIN`.
  - Updated `TenantAccessPolicyService` to enforce `PermissionsService.resolveTenantPermissions` (`UserPermissionGrant` grants & revocations) across `ALL_LOCATIONS`, `SELECTED_LOCATIONS`, `assertLocationPermission`, `canManageClientConnection`, and `canSyncClient`, plus verify organization ownership of `locationId`.
  - Updated `PostsService.access` to throw `UnauthorizedException` (`401`) when unauthenticated and `ForbiddenException` (`403`) on cross-org, unassigned-location, or missing-permission access; updated `PostsStudio.tsx` & `MediaStudio.tsx` error extraction.

### 2.4 Strict Request Validation (No Unvalidated `@Body()` / `@Query()`)
- Replaced untyped/raw request bodies and query parameters with `class-validator` DTOs across all 6 required domains (enforced globally by `ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true })`):
  - **Posts & Media (`server/src/posts/dto/studio.dto.ts`, `posts.module.ts`, `media.controller.ts`):** Added `CreatePostDto`, `UpdatePostDto`, `DeletePostQueryDto`, `DeletePostBodyDto`, `PostActionDto`, `SaveBrandProfileDto`, `SavePostAutoSettingsDto`, `GeneratePostAiTextDto`, `UploadStudioAssetDto`, `ListMediaQueryDto`, `UpdateMediaDto`, `MediaActionDto`, `PublishMediaDto`, `DeleteGoogleMediaDto`, `GenerateMediaAiDto` while preserving multipart file upload handling and updating `PostsStudio.tsx` (`pickEditableDraft`, `toAutoSettingsPayload`).
  - **Google Integration (`server/src/google/dto/google.dto.ts`, `google.controller.ts`, `platform-admin.dto.ts`, `platform-admin.controller.ts`):** Added `RetryFailedSyncDto`, `PlatformGoogleExchangeDto`, `PlatformSyncGoogleDto`, `PlatformRetryFailedSyncDto`.
  - **AI Reviews (`server/src/ai/dto/ai-review.dto.ts`, `ai-review.controller.ts`):** Added `GenerateDraftDto.expectedDraftVersion`, `GenerateDraftDto.idempotencyKey`, and `SaveReviewDraftDto`.
  - **Notifications (`server/src/notifications/dto/notifications.dto.ts`, `notification-center.controller.ts`):** Added `QueryNotificationsDto`, `UpdateNotificationPreferencesDto`, `UpdateNotificationPoliciesDto`, `UpdateNotificationStateDto`.
  - **Analytics (`server/src/analytics/dto/analytics.dto.ts`, `analytics.module.ts`):** Added `AnalyticsQueryDto`, `AnalyticsInsightsDto`.

### 2.5 Platform AI Security, Optimistic Locking & Cache Invalidation
- **Root Causes:** `PlatformAiReviewController` bypassed `UsageService` quota reservation/settlement, lacked per-review concurrency locking & idempotency, did not increment or verify `draftVersion`, allowed edits on `remoteDeletedAt` reviews, left `APPROVED` flags intact after draft edits, and AI/Automation workers omitted analytics cache invalidation.
- **Implementation:**
  - `PlatformAiReviewController`: injected `UsageService` + `@Optional() RedisService`, added per-review Redis/local concurrency lock (`acquireReviewDraftLock`), quota `reserveQuota` + transactional `settleOrChargeReservation` + rollback `releaseQuotaReservation`, `idempotencyKey` deduplication, `remoteDeletedAt` & `PUBLISHED`/`PUBLISH_QUEUED` guards, `expectedDraftVersion` optimistic check, atomic `updateMany` incrementing `draftVersion` & `automationVersion` and resetting prior `APPROVED` state back to `PENDING_APPROVAL`, `validateReplyDraftSafety`, and `invalidateAnalyticsCache`. Generation endpoints never publish directly.
  - Added `remoteDeletedAt` guards to `AiReviewService.enqueueSingleReviewJob`, `AiReplyProcessor`, and `ApprovalQueueService.loadAndAuthorizeReview`.
  - Added `draftVersion`/`automationVersion` increment in `AiReplyProcessor` and `invalidateAnalyticsCache` across `AiReplyProcessor`, `ApprovalQueueService`, and `ReviewProcessingService`.
  - Updated `PlatformAiAssistantPage.tsx` and `PlatformBusinessDetailPage.tsx` to transmit `expectedDraftVersion` and reload on `409`.

---

## 3. Files Modified & Added (Phase 3A.1 Scope)

### Backend (`server/src/` & `server/test/`)
- `app.module.ts`, `posts/dto/studio.dto.ts` *(new)*, `posts/posts.module.ts`, `posts/posts.service.ts`, `posts/media.controller.ts`
- `common/guards/jwt-auth.guard.ts`, `common/guards/platform-admin-auth.guard.ts`
- `common/constants/permissions.constants.ts`, `permissions/permissions.service.ts`, `agency/tenant-access-policy.service.ts`
- `users/users.controller.ts`, `users/users.service.ts`
- `platform-admin/dto/platform-users.dto.ts`, `platform-admin/dto/platform-admin.dto.ts`, `platform-admin/platform-admin.controller.ts`, `platform-admin/platform-admin.service.ts`, `platform-admin/platform-users.service.ts`
- `google/dto/google.dto.ts`, `google/google.controller.ts`
- `ai/dto/ai-review.dto.ts`, `ai/ai-review.controller.ts`, `ai/ai-review.service.ts`, `ai/ai-reply.processor.ts`
- `automation/approval-queue.service.ts`, `automation/review-processing.service.ts`
- `notifications/dto/notifications.dto.ts` *(new)*, `notifications/notification-center.controller.ts`
- `analytics/dto/analytics.dto.ts` *(new)*, `analytics/analytics.module.ts`
- Tests: `common/phase3a1-security.spec.ts` *(new)*, `common/guards/tenant-isolation.guards.spec.ts`, `test/phase3-user-access.e2e-spec.ts`, `test/phase5-authorization.e2e-spec.ts`

### Frontend (`frontend/src/`)
- `App.tsx`, `api/client.ts`, `components/auth/RouteGuards.tsx`, `contexts/AuthProvider.tsx`, `contexts/PlatformAuthProvider.tsx`
- `pages/ForceChangePasswordPage.tsx`, `pages/auth/TeamLoginPage.tsx`, `pages/tenant/SettingsPage.tsx`
- `pages/platform/PostsStudio.tsx`, `pages/platform/MediaStudio.tsx`, `pages/platform/PlatformAiAssistantPage.tsx`, `pages/platform/PlatformBusinessDetailPage.tsx`

---

## 4. API Contract Changes & Migration Requirements

- **API Contract Changes:**
  - `POST /api/v1/users/me/change-password` and `POST /api/v1/platform/me/change-password`: Re-enabled (previously returned `403`); both require strong password (`min 10 chars`, upper/lower/digit).
  - Unchanged routes when `mustChangePassword === true`: Non-`@AllowPasswordChange()` routes now return `403 { code: 'PASSWORD_CHANGE_REQUIRED' }` until changed.
  - `PostsService.access`: Authorization denials return `403` (`401` when unauthenticated) instead of `400`.
  - Unknown body/query properties across Posts, Media, Google, AI Review, Notifications, and Analytics endpoints now return `400 Bad Request` (`ValidationPipe`).
  - `PlatformAiReviewController` `generate-draft` / `save-draft`: Accept optional `expectedDraftVersion` and `idempotencyKey`, return `draftVersion` & `automationVersion`, and reject stale/deleted/concurrent states with `409`.
- **Database Schema / Migration Requirements:** **None.** Zero Prisma schema changes were required for Phase 3A.1 (`mustChangePassword`, `draftVersion`, `remoteDeletedAt`, and `UserPermissionGrant` columns already exist).

---

## 5. Before & After Verification Results

| Check | Baseline (Before 3A.1) | After Phase 3A.1 | Notes |
| --- | --- | --- | --- |
| Backend ESLint (`npm run lint`) | `0` errors (`10` warnings) | `0` errors (`15` warnings, `0` in edited/new source files) | Clean compile |
| Backend Build (`nest build`) | Passed | Passed (`exit 0`) | Clean |
| Backend Unit Tests (`npm test`) | `32/34` files, `213/215` tests passed | `33/35` files, `219/221` tests passed | All unit specs including `phase3a1-security.spec.ts` (`5/5`) and `tenant-isolation.guards.spec.ts` (`5/5`) passed |
| Live-DB Tests (`remaining-demo.spec.ts`, `studio-persistence.spec.ts`) | Failed (`EPERM 127.0.0.1:55449`) | Failed (`EPERM 127.0.0.1:55449`) | Sandbox blocks outbound TCP connect |
| Backend E2E (`phase3-user-access.e2e-spec.ts`, `phase5-authorization.e2e-spec.ts`) | Not run cleanly | Blocked (`connect EPERM 127.0.0.1:6379`) | BullMQ Redis connect blocked in sandbox |
| Frontend ESLint (`npm run lint`) | `0` errors, `0` warnings | `0` errors, `0` warnings | Clean |
| Frontend Build (`tsc -b && vite build`) | Passed | Passed (`184ms`) | Clean |
| Frontend Node Tests (`node --test tests/*.test.ts`) | `11/11` passed | `11/11` passed | Clean |
| Whitespace (`git diff --check`) | Passed | Passed (`0` issues) | Clean |

---

## 6. Targeted Browser QA Results

Executed against the built `frontend/dist` (`http://127.0.0.1:4199`) backed by local mock API (`http://127.0.0.1:5001`):
- **Authentication (`/team-login`):** Signed in as temporary-password user `tempuser@alpha.test`; redirected directly to `/force-change-password` with 0 console errors.
- **Restricted Session & Forced Password Change:** Direct navigation to `/dashboard` while flagged redirected back to `/force-change-password` (no redirect loop, no leaked workspace data). Wrong current password stayed on `/force-change-password` rendering inline alert `"Current password is incorrect"`. Valid password change redirected cleanly to `/dashboard`.
- **Dashboard & Settings (`/dashboard`, `/settings`):** Dashboard rendered `Alpha Bistro`, `BUSINESS_MANAGER` badge, KPIs, and recent reviews (`Alice Reviewer`); `/settings` rendered `Password & Sessions` change-password form while locking organization settings for non-OWNER/ADMIN.
- **Business Switching & Permissions (`/reviews`):** Switched from `Alpha Bistro` (`BUSINESS_MANAGER`, showing `Alice Reviewer` + reply/AI/sync controls) to `Beta Clinic` (`BUSINESS_VIEWER`), updating rendered reviews to `Bob Patient` and hiding/disabling reply/AI/sync write buttons (`"OWNER, ADMIN, or MANAGER role required to publish replies."`).
- **Unauthorized Navigation:** Tenant navigation to `/platform/users` rendered `404 Page not found`; `/platform-admin` redirected to tenant `/dashboard` with 0 console errors.
- **Browser QA Gap Observed:** `/locations` threw `TypeError: Cannot read properties of undefined (reading 'map')` during the run because the local mock `/google/retention-audit` stub returned `{}` rather than `GoogleRetentionSummary` arrays (`locations`/`memberships`/`invitations`), deferred to Phase 3A.2 defensive handling & re-test.

---

## 7. Remaining Security Findings, External Blockers & Acceptance Status

- **External / Environment Blockers:**
  1. **Sandbox Socket Isolation (`EPERM`):** All outbound TCP/Unix socket connects (`127.0.0.1:5432`, `127.0.0.1:6379`, `127.0.0.1:55449`) fail with `EPERM` inside the command sandbox, preventing live PostgreSQL, Redis, and BullMQ E2E integration tests in this environment. Must be executed in an unrestricted local PostgreSQL/Redis CI or staging runner.
  2. **Out-of-Scope Modules (Intentionally Excluded in 3A.1):** Phase 3A.2 operational reliability/AI safeguard hardening, Razorpay full billing lifecycle, and AmplisPulse modules (`ga4`, `search_console`, `reports`, `ranking`, `instagram`).
- **Acceptance Status:** **`LOCALLY ACCEPTED`** — All Phase 3A.1 code hardening, DTO validation, RBAC/tenant isolation, password lifecycle, unit regression tests, builds, lints, and targeted auth/switching/permission/unauthorized browser checks passed locally.
