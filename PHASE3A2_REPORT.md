# Meridian GBP — Phase 3A.2 Functional Reliability & AI Safety Report

**Acceptance Status:** `LOCALLY ACCEPTED`

Phase 3A.2 completed without production changes, live publishing, billing changes, commits, or deployments. All modified builds, lints, unit/reliability specs, whitespace checks, and targeted browser QA flows passed cleanly locally; live PostgreSQL/Redis integration suites remain blocked in this sandbox environment by outbound localhost TCP `EPERM`.

---

## 1. Phase 3A.1 Prerequisite Verification

- Completed targeted browser re-verification and authored [PHASE3A1_REPORT.md](file:///Users/ashishkumar/Desktop/B2B/PHASE3A1_REPORT.md) (`LOCALLY ACCEPTED`).
- Resolved the browser-identified `/locations` white-screen crash in `LocationsPage.tsx` caused by unguarded `configStatus.issues.map(...)` and partial `retentionAudit.counts` reads.

---

## 2. Phase 3A.2 Changes Implemented

### Backend (`server/src/`)
- **AI / Automation / Publishing Cache Invalidation:**
  - `automation/emergency-stop.service.ts`: Added `invalidateAnalyticsCache(this.redisService)` on `setEmergencyStop`.
  - `automation/automation-settings.service.ts`: Injected `@Optional() RedisService` and added `invalidateAnalyticsCache(this.redisService)` across `updateOrganizationSettings`, `setOrganizationConsent`, `updateLocationSettings`, and `setLocationConsent`.
  - `automation/review-processing.service.ts`: Added `invalidateAnalyticsCache(this.redisService)` on emergency-stop pause, disabled mode skip, safety escalation, final retry failure, and stalled job recovery.
  - `automation/reply-publishing.service.ts`: Added `invalidateAnalyticsCache(this.redisService)` across `setLivePublishingEnabled`, `setPublishingControl`, `requestPublish`, `enqueueAutoPilotPublish`, `retryAttempt`, `cancelAttempt`, `handleNonRetryableGoogleError`, `markBlocked`, and permanent publish failures.
- **Failed-Job Recovery, Duplicate Job Prevention & Safeguards:**
  - `automation/review-processing.service.ts`: Extended `reconcileStaleOutboxEvents()` to recover orphaned `ReviewStatus.AI_PROCESSING` rows older than 5 minutes back to `ReviewStatus.FAILED` (`autoPublishEligible: false`) for safe manual retry alongside stale `OutboxEvent` recovery.
  - `automation/reply-publishing.service.ts`: Added `remoteDeletedAt` guard in `loadAndAuthorizeReview(..., 'PUBLISH')` (`ConflictException`) alongside existing idempotency keys, optimistic version checks, and emergency-stop gates.
  - `posts/posts.service.ts`: Added `EmergencyStopService` check in scheduled `generateAuto(...)` so recurring AI post generation pauses safely during an active global emergency stop.
- **Regression Spec:**
  - `common/phase3a2-reliability.spec.ts` *(new)*: Covers cache invalidation across Emergency Stop, Automation Settings, Review Processing, and Reply Publishing; stalled `AI_PROCESSING` + outbox recovery; scheduled AI post generation Emergency Stop pause; remotely deleted reply publishing denial; and duplicate retry prevention.

### Frontend (`frontend/src/`)
- **Shared Unsaved-Changes Protection:**
  - `hooks/useUnsavedChanges.ts` *(new)*: Reusable `useUnsavedChanges` (`beforeunload` + internal link-click prompt) and `confirmDiscardChanges` helper.
  - Wired into `pages/tenant/ReviewsPage.tsx`, `pages/tenant/SettingsPage.tsx`, `pages/automation/AutomationSettingsPage.tsx`, `pages/automation/ApprovalQueuePage.tsx`, `pages/platform/PlatformAiAssistantPage.tsx`, and `pages/platform/PostsStudio.tsx` (`prevEditorOpen` derived baseline reset).
- **Duplicate Submission & Workflow Error Hardening:**
  - Added synchronous `useRef` in-flight locks preventing double-clicks across `ReviewsPage.tsx`, `SettingsPage.tsx`, `AutomationSettingsPage.tsx`, `ApprovalQueuePage.tsx`, `PlatformAiAssistantPage.tsx`, and `PostsStudio.tsx` (`run` global + per-`postId` lock).
  - Hardened `pages/tenant/LocationsPage.tsx` against missing `configStatus.issues` and partial `retentionAudit.counts`.

---

## 3. Verification Results

| Check | Result | Notes |
| --- | --- | --- |
| Backend ESLint (`npm run lint`) | `0` errors (`15` pre-existing warnings) | `0` warnings in modified/new files |
| Backend Build (`nest build`) | Passed (`exit 0`) | Clean |
| Backend Unit & Reliability Tests (`npm test`) | `34/36` files, `223/225` tests passed | Includes `phase3a1-security.spec.ts` (`5/5`) and `phase3a2-reliability.spec.ts` (`4/4`); `remaining-demo.spec.ts` and `studio-persistence.spec.ts` failed on `connect EPERM 127.0.0.1:55449` |
| Frontend ESLint (`npm run lint`) | `0` errors, `0` warnings | Clean |
| Frontend Build (`tsc -b && vite build`) | Passed (`211ms`) | Clean |
| Frontend Node Tests (`node --test tests/*.test.ts`) | `11/11` passed | Clean |
| Git Whitespace (`git diff --check`) | Passed (`0` issues) | Clean |

### Targeted Browser QA (`http://localhost:4199` / mock API `http://localhost:5001`)
- **0 JS console errors, 0 warnings** across the full session:
  1. `/team-login` -> `/force-change-password` -> `/dashboard` rendered `Alpha Bistro` (`BUSINESS_MANAGER`, `Alice Reviewer`).
  2. `/locations` rendered `Alpha Downtown Branch`, `Google OAuth` status (even with omitted `configStatus.issues`), and `Retention Audit` cleanly with zero white screens.
  3. Switching via `Business Switcher` to `Beta Clinic` (`BUSINESS_VIEWER`) updated `/locations` to `Beta North Clinic`, hid `Sync Locations` and `Retention Audit`, and disabled `Continue with Google`.
  4. Typing `"Drafting reply..."` on `/reviews` (`Alice Reviewer`) showed `Unsaved draft` / `Unsaved local draft preserved`; clicking `Locations` triggered `"You have unsaved review reply drafts. Discard changes and leave?."` and dismissing preserved `/reviews` and the draft text.

---

## 4. External / Environment Blockers

- **Sandbox TCP `connect EPERM`:** Outbound localhost socket connections (`127.0.0.1:5432`, `127.0.0.1:6379`, `127.0.0.1:55449`) fail with `EPERM` inside the command sandbox, blocking live PostgreSQL/BullMQ Redis integration E2E execution. Run full E2E integration suites against isolated PostgreSQL/Redis outside the socket-restricted sandbox prior to staging promotion.
- **Deferred Scope (Per Roadmap):** Billing lifecycle (Razorpay plan pricing, webhook worker, invoices) and future AmplisPulse modules (`ga4`, `search_console`, `reports`, `ranking`, `instagram`) remain out of scope for Phase 3A.2.
